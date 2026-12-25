import {
  computeCandidateCount,
  display,
  matchesDomain,
  truncateSnippet,
} from '../search/filter.js';
import { decodeScopedArgs, mergeProviderParams } from '../search/schema.js';
import type {
  Json,
  JsonObject,
  OptionSpec,
  ProviderExtra,
  WebProviderDescriptor,
} from '../search/types.js';
import { asText, buildHeaders, extractResultsArray, requireApiKey } from './helpers.js';

const OPTIONS: readonly OptionSpec[] = [
  {
    flag: 'languages',
    path: ['languages'],
    kind: 'text',
    many: true,
    maxItems: 8,
    scopes: ['single', 'named'],
    help: '语言代码过滤（最多 8 项，重复传参）',
  },
  {
    flag: 'location',
    path: ['location'],
    kind: 'text',
    scopes: ['single', 'named'],
    help: '地区代码（如 CN, US）',
  },
  {
    flag: 'categories',
    path: ['categories'],
    kind: 'enum',
    many: true,
    choices: ['news', 'finance', 'legal', 'publications', 'companies', 'people', 'maps'],
    scopes: ['single', 'named'],
    help: '内容分类（重复传参）',
  },
  {
    flag: 'include_text',
    path: ['include_text'],
    kind: 'bool',
    scopes: ['single'],
    help: '是否抓取全文（默认 false）',
    defaultHint: 'false',
  },
];

const PROTECTED_PATHS = [
  'query',
  'num_results',
  'domains',
  'exclude_domains',
  'published_after',
  'published_before',
  'max_snippet_characters',
] as const;

export type EpochalExtra = ProviderExtra<
  'epochal',
  {
    readonly languages?: readonly string[];
    readonly location?: string;
    readonly categories?: readonly string[];
    readonly include_text?: boolean;
  }
>;

export interface EpochalParams extends JsonObject {
  readonly query: string;
  readonly num_results: number;
  readonly languages?: readonly string[];
  readonly location?: string;
  readonly categories?: readonly string[];
  readonly include_text?: boolean;
  readonly max_snippet_characters?: number;
  readonly domains?: readonly string[];
  readonly exclude_domains?: readonly string[];
  readonly published_after?: string;
  readonly published_before?: string;
}

export const epochalDescriptor: WebProviderDescriptor<'epochal', EpochalExtra, EpochalParams> = {
  name: 'epochal',
  kind: 'web',
  listOrder: 3,
  fusionOrder: 3,
  requiredConfig: ['PLATYPUS_EPOCHAL_API_KEY'],
  options: OPTIONS,
  protectedPaths: PROTECTED_PATHS,
  summary: 'Epochal Live Search (POST /v1/search)',
  web: {
    capabilities: {
      coefficient: 1.5,
      transport: 'POST',
      count: 'mapped',
      dates: 'bounds',
      include: 'many',
      exclude: 'push',
      pathPush: false,
      responseKinds: ['results'],
      requestId: 'safe',
    },
    decode(tokens, scope) {
      return decodeScopedArgs<'epochal', EpochalExtra>(
        'epochal',
        OPTIONS,
        PROTECTED_PATHS,
        tokens,
        scope,
      );
    },
    plan(common, extra, coefficient) {
      const count = computeCandidateCount(common, false);
      const time: Record<string, string> = {};
      if (common.dates.lower) time.published_after = `${common.dates.lower}T00:00:00Z`;
      if (common.dates.upper) time.published_before = `${common.dates.upper}T23:59:59Z`;

      const domains = common.domains.site ? [common.domains.site.host] : common.domains.include;
      const defaults: Record<string, Json> = { include_text: false };
      if (common.snippetMaxChars >= 1 && common.snippetMaxChars <= 10000) {
        defaults.max_snippet_characters = common.snippetMaxChars;
      }
      const generated: Record<string, Json> = {
        ...time,
        query: common.query,
        num_results: count,
      };
      if (domains.length) {
        const effectiveDomains = domains.filter((d) => !matchesDomain(d, common.domains.exclude));
        if (!effectiveDomains.length) {
          return {
            ready: false,
            issue: {
              kind: 'input',
              reason: '域名或站点路径条件互斥',
            },
          };
        }
        generated.domains = effectiveDomains;
      }
      if (common.domains.exclude.length) generated.exclude_domains = [...common.domains.exclude];

      const params = mergeProviderParams(
        'epochal',
        OPTIONS,
        defaults,
        generated,
        extra,
      ) as EpochalParams;
      return {
        ready: true,
        plan: {
          provider: 'epochal',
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
      const apiKey = requireApiKey(ctx.getConfig, 'PLATYPUS_EPOCHAL_API_KEY');
      const headers = buildHeaders(
        { 'Content-Type': 'application/json', 'x-api-key': apiKey },
        'PLATYPUS_EPOCHAL_API_KEY',
      );
      return [
        'https://api.epochal.com/v1/search',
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
        published_at: asText(row.published_at) || null,
      };
    },
  },
};
