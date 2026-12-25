import { computeCandidateCount, display, truncateSnippet } from '../search/filter.js';
import { decodeScopedArgs, mergeProviderParams } from '../search/schema.js';
import type {
  AuditTime,
  Json,
  JsonObject,
  OptionSpec,
  ProviderExtra,
  WebProviderDescriptor,
} from '../search/types.js';
import { asText, buildHeaders, extractResultsArray, requireApiKey } from './helpers.js';

const OPTIONS: readonly OptionSpec[] = [
  {
    flag: 'depth',
    path: ['depth'],
    kind: 'enum',
    choices: ['flash', 'fast', 'standard', 'deep'],
    scopes: ['single'],
    help: '检索深度（deep 费用较高，仅单家可用）',
    defaultHint: 'standard',
  },
  {
    flag: 'includeImages',
    path: ['includeImages'],
    kind: 'bool',
    scopes: ['single'],
    help: '是否包含图片结果',
  },
];

const PROTECTED_PATHS = [
  'q',
  'maxResults',
  'outputType',
  'includeDomains',
  'excludeDomains',
  'fromDate',
  'toDate',
] as const;

export type LinkupExtra = ProviderExtra<
  'linkup',
  {
    readonly depth?: string;
    readonly includeImages?: boolean;
  }
>;

export interface LinkupParams extends JsonObject {
  readonly q: string;
  readonly maxResults: number;
  readonly outputType: string;
  readonly depth?: string;
  readonly includeImages?: boolean;
  readonly includeDomains?: readonly string[];
  readonly excludeDomains?: readonly string[];
  readonly fromDate?: string;
  readonly toDate?: string;
}

export const linkupDescriptor: WebProviderDescriptor<'linkup', LinkupExtra, LinkupParams> = {
  name: 'linkup',
  kind: 'web',
  listOrder: 6,
  fusionOrder: 10,
  requiredConfig: ['PLATYPUS_LINKUP_API_KEY'],
  options: OPTIONS,
  protectedPaths: PROTECTED_PATHS,
  summary: 'Linkup Search API (POST /v1/search)',
  web: {
    capabilities: {
      coefficient: 0.5,
      transport: 'POST',
      count: 'mapped',
      dates: 'strictPair',
      include: 'many',
      exclude: 'push',
      pathPush: false,
      responseKinds: ['searchResults'],
      requestId: 'safe',
    },
    decode(tokens, scope) {
      return decodeScopedArgs<'linkup', LinkupExtra>(
        'linkup',
        OPTIONS,
        PROTECTED_PATHS,
        tokens,
        scope,
      );
    },
    plan(common, extra, coefficient) {
      const { lower, upper } = common.dates;
      if ((lower && lower <= '1970-01-01') || (upper && upper <= '1970-01-01')) {
        return {
          ready: false,
          issue: {
            kind: 'unsupportedRange',
            skipReason: 'linkup_date_range',
            reason: 'Linkup 日期必须晚于 1970-01-01',
          },
        };
      }
      const sameDay = Boolean(lower && upper && lower === upper);
      const time: Record<string, string> = {};
      if (sameDay && upper) {
        // Linkup 要求 fromDate 严格早于 toDate，同日窗口只下推 toDate 并本地精筛。
        time.toDate = upper;
      } else {
        if (lower) time.fromDate = lower;
        if (upper) time.toDate = upper;
      }

      const count = computeCandidateCount(common, sameDay);
      const domains = common.domains.site ? [common.domains.site.host] : common.domains.include;
      const defaults: JsonObject = {
        depth: 'standard',
        outputType: 'searchResults',
      };
      const generated: Record<string, Json> = {
        ...time,
        q: common.query,
        maxResults: count,
      };
      if (domains.length) generated.includeDomains = [...domains];
      if (common.domains.exclude.length) generated.excludeDomains = [...common.domains.exclude];

      const params = mergeProviderParams(
        'linkup',
        OPTIONS,
        defaults,
        generated,
        extra,
      ) as LinkupParams;
      const auditTime: AuditTime = sameDay && upper ? { toDate: upper, single_day: 'local' } : time;
      return {
        ready: true,
        plan: {
          provider: 'linkup',
          params,
          count,
          coefficient,
          time: auditTime,
          dateCheck: sameDay ? 'exactDay' : 'none',
          filters: common,
          responseKind: 'searchResults',
        },
      };
    },
    buildRequest(plan, ctx) {
      const apiKey = requireApiKey(ctx.getConfig, 'PLATYPUS_LINKUP_API_KEY');
      const headers = buildHeaders(
        { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        'PLATYPUS_LINKUP_API_KEY',
      );
      return [
        'https://api.linkup.so/v1/search',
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
      const { snippet, truncated } = truncateSnippet(asText(row.content), maxChars);
      return {
        title: display(asText(row.name)) || null,
        snippet,
        truncated,
        published_at: asText(row.publishedAt) || null,
      };
    },
  },
};
