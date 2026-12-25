import { mdy, shiftDay, validDay } from '../search/date.js';
import { computeCandidateCount, display, truncateSnippet } from '../search/filter.js';
import { decodeScopedArgs, mergeProviderParams } from '../search/schema.js';
import {
  type Json,
  type JsonObject,
  type OptionSpec,
  PreflightError,
  type ProviderExtra,
  type WebProviderDescriptor,
} from '../search/types.js';
import { asText, buildHeaders, extractResultsArray, requireApiKey } from './helpers.js';

const OPTIONS: readonly OptionSpec[] = [
  {
    flag: 'search_type',
    path: ['search_type'],
    kind: 'enum',
    choices: ['web', 'fast', 'people'],
    scopes: ['single'],
    help: '搜索类型',
    defaultHint: 'web',
  },
  {
    flag: 'country',
    path: ['country'],
    kind: 'text',
    pattern: /^[A-Za-z]{2}$/u,
    patternHint: '必须为 2 位 ISO 3166-1 国家代码',
    scopes: ['single', 'named'],
    help: '国家/地区代码（如 US, CN）',
  },
  {
    flag: 'search_language_filter',
    path: ['search_language_filter'],
    kind: 'text',
    many: true,
    maxItems: 20,
    pattern: /^[A-Za-z]{2}$/u,
    patternHint: '每项必须为 2 位 ISO 639-1 语言代码',
    scopes: ['single', 'named'],
    help: '语言代码过滤（可重复传入）',
  },
  {
    flag: 'search_recency_filter',
    path: ['search_recency_filter'],
    kind: 'enum',
    choices: ['hour', 'day', 'week', 'month', 'year'],
    scopes: ['single'],
    help: '相对时间窗口（不能与公共日期参数混用）',
  },
  {
    flag: 'last_updated_after_filter',
    path: ['last_updated_after_filter'],
    kind: 'text',
    pattern: /^\d{2}\/\d{2}\/\d{4}$/u,
    patternHint: '必须为 MM/DD/YYYY 格式',
    scopes: ['single'],
    help: '最后更新起始日期 (MM/DD/YYYY)',
  },
  {
    flag: 'last_updated_before_filter',
    path: ['last_updated_before_filter'],
    kind: 'text',
    pattern: /^\d{2}\/\d{2}\/\d{4}$/u,
    patternHint: '必须为 MM/DD/YYYY 格式',
    scopes: ['single'],
    help: '最后更新截止日期 (MM/DD/YYYY)',
  },
];

const PROTECTED_PATHS = [
  'query',
  'max_results',
  'search_domain_filter',
  'search_after_date_filter',
  'search_before_date_filter',
] as const;

function validateMdyDate(flag: string, value: Json | undefined): void {
  if (typeof value !== 'string') return;
  const [mm, dd, yyyy] = value.split('/');
  if (!mm || !dd || !yyyy || !validDay(`${yyyy}-${mm}-${dd}`)) {
    throw new PreflightError(`--perplexity.${flag} 不是有效的日历日期 (MM/DD/YYYY): ${value}`);
  }
}

export type PerplexityExtra = ProviderExtra<
  'perplexity',
  {
    readonly search_type?: string;
    readonly country?: string;
    readonly search_language_filter?: readonly string[];
    readonly search_recency_filter?: string;
    readonly last_updated_after_filter?: string;
    readonly last_updated_before_filter?: string;
  }
>;

export interface PerplexityParams extends JsonObject {
  readonly query: string;
  readonly max_results: number;
  readonly search_type?: string;
  readonly country?: string;
  readonly search_language_filter?: readonly string[];
  readonly search_recency_filter?: string;
  readonly last_updated_after_filter?: string;
  readonly last_updated_before_filter?: string;
  readonly search_domain_filter?: readonly string[];
  readonly search_after_date_filter?: string;
  readonly search_before_date_filter?: string;
}

export const perplexityDescriptor: WebProviderDescriptor<
  'perplexity',
  PerplexityExtra,
  PerplexityParams
> = {
  name: 'perplexity',
  kind: 'web',
  listOrder: 8,
  fusionOrder: 2,
  requiredConfig: ['PLATYPUS_PERPLEXITY_API_KEY'],
  options: OPTIONS,
  protectedPaths: PROTECTED_PATHS,
  summary: 'Perplexity Search API (POST /search)',
  web: {
    capabilities: {
      coefficient: 1.5,
      transport: 'POST',
      count: 'mapped',
      dates: 'bounds',
      include: 'many',
      exclude: 'local',
      pathPush: false,
      responseKinds: ['results'],
      requestId: 'safe',
    },
    decode(tokens, scope) {
      const extra = decodeScopedArgs<'perplexity', PerplexityExtra>(
        'perplexity',
        OPTIONS,
        PROTECTED_PATHS,
        tokens,
        scope,
      );
      validateMdyDate('last_updated_after_filter', extra.last_updated_after_filter);
      validateMdyDate('last_updated_before_filter', extra.last_updated_before_filter);
      return extra;
    },
    plan(common, extra, coefficient) {
      if (extra.search_recency_filter !== undefined && (common.dates.lower || common.dates.upper)) {
        throw new PreflightError('--perplexity.search_recency_filter 不能与公共日期参数同时使用');
      }
      const time: Record<string, string> = {};
      if (common.dates.lower) {
        time.search_after_date_filter = mdy(common.dates.lower);
      }
      if (common.dates.upper) {
        const exclusiveUpper = shiftDay(common.dates.upper, 1);
        if (!exclusiveUpper) {
          return {
            ready: false,
            issue: {
              kind: 'unsupportedRange',
              skipReason: 'date_range_unrepresentable',
              reason: 'Perplexity 结束日期无法转换为次日排他上界',
            },
          };
        }
        time.search_before_date_filter = mdy(exclusiveUpper);
      }

      const count = computeCandidateCount(common, false);
      const domains = common.domains.site ? [common.domains.site.host] : common.domains.include;
      const defaults: JsonObject = { search_type: 'web' };
      const generated: Record<string, Json> = {
        ...time,
        query: common.query,
        max_results: count,
      };
      if (domains.length) generated.search_domain_filter = [...domains];

      const params = mergeProviderParams(
        'perplexity',
        OPTIONS,
        defaults,
        generated,
        extra,
      ) as PerplexityParams;
      return {
        ready: true,
        plan: {
          provider: 'perplexity',
          params,
          count,
          coefficient,
          time,
          dateCheck: 'none',
          filters: common,
          responseKind: 'results',
        },
      };
    },
    buildRequest(plan, ctx) {
      const apiKey = requireApiKey(ctx.getConfig, 'PLATYPUS_PERPLEXITY_API_KEY');
      const headers = buildHeaders(
        { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        'PLATYPUS_PERPLEXITY_API_KEY',
      );
      return [
        'https://api.perplexity.ai/search',
        {
          method: 'POST',
          headers,
          body: JSON.stringify(plan.params),
          signal: ctx.signal,
        },
      ];
    },
    extractRows(raw) {
      return extractResultsArray(raw.body, raw.safeRequestId);
    },
    mapHit(row, maxChars) {
      const { snippet, truncated } = truncateSnippet(asText(row.snippet), maxChars);
      return {
        title: display(asText(row.title)) || null,
        snippet,
        truncated,
        published_at: asText(row.date) || null,
      };
    },
  },
};
