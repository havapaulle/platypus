import { computeCandidateCount, display, truncateSnippet } from '../search/filter.js';
import { decodeScopedArgs, mergeProviderParams } from '../search/schema.js';
import {
  type AuditTime,
  type Json,
  type JsonObject,
  type OptionSpec,
  type ProviderExtra,
  ResponseError,
  type WebProviderDescriptor,
} from '../search/types.js';
import { asRecord, asText, assertObjectBody, buildHeaders, requireApiKey } from './helpers.js';
import { safeRequestId } from './safe-http.js';

const OPTIONS: readonly OptionSpec[] = [
  {
    flag: 'country',
    path: ['country'],
    kind: 'text',
    pattern: /^[A-Za-z]{2}$/u,
    patternHint: '必须为 2 位国家代码',
    scopes: ['single', 'named'],
    help: '国家/地区代码（如 CN, US）',
  },
  {
    flag: 'language',
    path: ['language'],
    kind: 'text',
    scopes: ['single', 'named'],
    help: '语言代码（汉字查询默认 ZH-HANS）',
  },
  {
    flag: 'safesearch',
    path: ['safesearch'],
    kind: 'enum',
    choices: ['off', 'moderate', 'strict'],
    scopes: ['single', 'named'],
    help: '安全搜索过滤',
  },
  {
    flag: 'extraction.extraction_mode',
    path: ['extraction', 'extraction_mode'],
    kind: 'enum',
    choices: ['highlights', 'full'],
    scopes: ['single'],
    help: '片段提取模式',
    defaultHint: 'highlights',
  },
];

const PROTECTED_PATHS = [
  'query',
  'count',
  'freshness',
  'include_domains',
  'exclude_domains',
] as const;

export type YouExtra = ProviderExtra<
  'you',
  {
    readonly country?: string;
    readonly language?: string;
    readonly safesearch?: string;
    readonly 'extraction.extraction_mode'?: string;
  }
>;

export interface YouParams extends JsonObject {
  readonly query: string;
  readonly count: number;
  readonly freshness?: string;
  readonly country?: string;
  readonly language?: string;
  readonly safesearch?: string;
  readonly include_domains?: readonly string[];
  readonly exclude_domains?: readonly string[];
  readonly extraction?: JsonObject;
}

export const youDescriptor: WebProviderDescriptor<'you', YouExtra, YouParams> = {
  name: 'you',
  kind: 'web',
  listOrder: 11,
  fusionOrder: 8,
  requiredConfig: ['PLATYPUS_YOU_API_KEY'],
  options: OPTIONS,
  protectedPaths: PROTECTED_PATHS,
  summary: 'You.com Web Search (POST /v1/search)',
  web: {
    capabilities: {
      coefficient: 0.8,
      transport: 'POST',
      count: 'mapped',
      dates: 'pairOnly',
      include: 'many',
      exclude: 'exclusive',
      pathPush: false,
      responseKinds: ['results.web'],
      requestId: 'safe',
    },
    decode(tokens, scope) {
      return decodeScopedArgs<'you', YouExtra>('you', OPTIONS, PROTECTED_PATHS, tokens, scope);
    },
    plan(common, extra, coefficient) {
      const hasBothDates = Boolean(common.dates.lower && common.dates.upper);
      const hasAnyDate = Boolean(common.dates.lower || common.dates.upper);
      const localTime = hasAnyDate && !hasBothDates;
      const count = computeCandidateCount(common, localTime);

      const time: Record<string, string> = {};
      if (hasBothDates) {
        time.freshness = `${common.dates.lower}to${common.dates.upper}`;
      }

      const domains = common.domains.site ? [common.domains.site.host] : common.domains.include;
      const defaults: Record<string, Json> = {
        extraction: { extraction_mode: 'highlights' },
      };
      if (/[\p{Script=Han}]/u.test(common.query)) {
        defaults.language = 'ZH-HANS';
      }

      const generated: Record<string, Json> = {
        ...time,
        query: common.query,
        count,
      };
      // You.com include_domains 与 exclude_domains 互斥，同存时只下推 include_domains，排除本地处理。
      if (domains.length) generated.include_domains = [...domains];
      else if (common.domains.exclude.length)
        generated.exclude_domains = [...common.domains.exclude];

      const params = mergeProviderParams('you', OPTIONS, defaults, generated, extra) as YouParams;
      const auditTime: AuditTime = localTime ? 'local' : time;
      return {
        ready: true,
        plan: {
          provider: 'you',
          params,
          count,
          coefficient,
          time: auditTime,
          dateCheck: localTime ? 'calendarDay' : 'none',
          filters: common,
          responseKind: 'results.web',
        },
      };
    },
    buildRequest(plan, ctx) {
      const apiKey = requireApiKey(ctx.getConfig, 'PLATYPUS_YOU_API_KEY');
      const headers = buildHeaders(
        { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
        'PLATYPUS_YOU_API_KEY',
      );
      return [
        'https://ydc-index.io/v1/search',
        {
          method: 'POST',
          headers,
          body: JSON.stringify(plan.params),
          signal: ctx.signal,
        },
      ];
    },
    extractRows(raw) {
      const root = assertObjectBody(raw.body, raw.safeRequestId);
      if (root.error) {
        throw new ResponseError('upstream_error', undefined, {
          requestId: safeRequestId(root.request_id) ?? raw.safeRequestId,
        });
      }
      const list = asRecord(root.results).web;
      if (!Array.isArray(list)) {
        throw new ResponseError('invalid_response', 'missing results array', {
          requestId: safeRequestId(root.request_id) ?? raw.safeRequestId,
        });
      }
      return list;
    },
    mapHit(row, maxChars) {
      const contents = asRecord(row.contents);
      const highlights = Array.isArray(contents.highlights)
        ? contents.highlights.map(asText).filter(Boolean).join('\n\n')
        : '';
      const snippets = Array.isArray(row.snippets)
        ? row.snippets.map(asText).filter(Boolean).join(' … ')
        : '';
      const rawSnippet = highlights || snippets || asText(row.description);
      const { snippet, truncated } = truncateSnippet(rawSnippet, maxChars);
      return {
        title: display(asText(row.title)) || null,
        snippet,
        truncated,
        published_at: asText(row.page_age) || null,
      };
    },
  },
};
