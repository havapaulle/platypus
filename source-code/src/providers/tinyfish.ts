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
    flag: 'language',
    path: ['language'],
    kind: 'text',
    scopes: ['single', 'named'],
    help: '语言代码（如 zh, en）',
  },
  {
    flag: 'location',
    path: ['location'],
    kind: 'text',
    scopes: ['single', 'named'],
    help: '地区代码（如 CN, US）',
  },
  {
    flag: 'page',
    path: ['page'],
    kind: 'int',
    min: 0,
    max: 10,
    scopes: ['single'],
    help: '页码 (0-10)',
  },
  {
    flag: 'domain_type',
    path: ['domain_type'],
    kind: 'enum',
    choices: ['news', 'research_paper'],
    scopes: ['single'],
    help: '垂直类型（research_paper 不能与公共日期同用）',
  },
  {
    flag: 'recency_minutes',
    path: ['recency_minutes'],
    kind: 'int',
    min: 1,
    scopes: ['single'],
    help: '最近分钟数（不能与公共日期同用）',
  },
  {
    flag: 'purpose',
    path: ['purpose'],
    kind: 'text',
    scopes: ['single'],
    help: '检索目的说明',
  },
];

const PROTECTED_PATHS = [
  'query',
  'include_domains',
  'exclude_domains',
  'after_date',
  'before_date',
] as const;

export type TinyFishExtra = ProviderExtra<
  'tinyfish',
  {
    readonly language?: string;
    readonly location?: string;
    readonly page?: number;
    readonly domain_type?: string;
    readonly recency_minutes?: number;
    readonly purpose?: string;
  }
>;

export interface TinyFishParams extends JsonObject {
  readonly query: string;
  readonly language?: string;
  readonly location?: string;
  readonly page?: number;
  readonly domain_type?: string;
  readonly recency_minutes?: number;
  readonly purpose?: string;
  readonly include_domains?: string;
  readonly exclude_domains?: string;
  readonly after_date?: string;
  readonly before_date?: string;
}

export const tinyfishDescriptor: WebProviderDescriptor<'tinyfish', TinyFishExtra, TinyFishParams> =
  {
    name: 'tinyfish',
    kind: 'web',
    listOrder: 10,
    fusionOrder: 9,
    requiredConfig: ['PLATYPUS_TINYFISH_API_KEY'],
    options: OPTIONS,
    protectedPaths: PROTECTED_PATHS,
    summary: 'TinyFish TinySearch (GET /)',
    web: {
      capabilities: {
        coefficient: 0.5,
        transport: 'GET',
        count: 'local',
        dates: 'bounds',
        include: 'csv',
        exclude: 'csv',
        pathPush: false,
        responseKinds: ['results'],
        requestId: 'safe',
      },
      decode(tokens, scope) {
        return decodeScopedArgs<'tinyfish', TinyFishExtra>(
          'tinyfish',
          OPTIONS,
          PROTECTED_PATHS,
          tokens,
          scope,
        );
      },
      plan(common, extra, coefficient) {
        const hasDates = Boolean(common.dates.lower || common.dates.upper);
        if (hasDates && extra.recency_minutes !== undefined) {
          throw new PreflightError('--tinyfish.recency_minutes 不能与公共日期参数同用');
        }
        if (hasDates && extra.domain_type === 'research_paper') {
          throw new PreflightError('--tinyfish.domain_type research_paper 不支持公共日期参数');
        }
        const time: Record<string, string> = {};
        if (common.dates.lower) time.after_date = common.dates.lower;
        if (common.dates.upper) time.before_date = common.dates.upper;

        const count = computeCandidateCount(common, false);
        const domains = common.domains.site ? [common.domains.site.host] : common.domains.include;
        const generated: Record<string, Json> = {
          ...time,
          query: common.query,
        };
        const includeCsv = domains.join(',');
        const excludeCsv = common.domains.exclude.join(',');
        if (includeCsv.length + excludeCsv.length <= 1000) {
          if (includeCsv) generated.include_domains = includeCsv;
          if (excludeCsv) generated.exclude_domains = excludeCsv;
        }

        const params = mergeProviderParams(
          'tinyfish',
          OPTIONS,
          {},
          generated,
          extra,
        ) as TinyFishParams;
        return {
          ready: true,
          plan: {
            provider: 'tinyfish',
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
        const apiKey = requireApiKey(ctx.getConfig, 'PLATYPUS_TINYFISH_API_KEY');
        const headers = buildHeaders(
          { Accept: 'application/json', 'X-API-Key': apiKey },
          'PLATYPUS_TINYFISH_API_KEY',
        );
        const url = new URL('https://api.search.tinyfish.ai/');
        for (const [name, value] of Object.entries(plan.params)) {
          if (value !== undefined && value !== null) {
            url.searchParams.set(
              name,
              Array.isArray(value)
                ? value.map((item) => String(item)).join(',')
                : typeof value === 'string'
                  ? value
                  : JSON.stringify(value),
            );
          }
        }
        return [
          url.toString(),
          {
            method: 'GET',
            headers,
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
