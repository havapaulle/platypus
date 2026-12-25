import type { GetConfig } from '../config.js';
import { asRecord, asText } from '../providers/helpers.js';
import { collectConfiguredSecrets, getWebProvider } from '../providers/registry.js';
import {
  extractHeaderRequestId,
  formatHttpError,
  isRedirectStatus,
  sanitizeRequestId,
  sanitizeSecretText,
} from '../providers/safe-http.js';
import { canonicalUrl, createEmptyStats, dropStat, freezeStats, rejectRow } from './filter.js';
import {
  type ExecutedVO,
  type FailureKind,
  type JsonObject,
  type MutableStats,
  type OutcomeVO,
  PreflightError,
  type ProviderPlan,
  type ReadySearch,
  ResponseError,
  type SearchRequestDTO,
  type SkipReason,
  type TransportContext,
  type VoteVO,
  type WebId,
  type WebProviderDescriptor,
} from './types.js';

const MAX_REASON_CHARS = 160;

export { sanitizeSecretText };

function sanitizeReason(raw: string, secrets: readonly string[]): string | undefined {
  const out = sanitizeSecretText(raw, secrets)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: strip non-printable control characters
    .replace(/[\u0000-\u001F\u007F]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!out) return undefined;
  const points = Array.from(out);
  return points.length > MAX_REASON_CHARS ? `${points.slice(0, MAX_REASON_CHARS).join('')}…` : out;
}

function safeErrorCode(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.code === 'string' && /^[A-Z0-9_]{2,40}$/u.test(record.code)) {
    return record.code;
  }
  if (Array.isArray(record.errors)) {
    for (const item of record.errors) {
      const nested = safeErrorCode(item);
      if (nested) return nested;
    }
  }
  return record.cause ? safeErrorCode(record.cause) : undefined;
}

function safeNetworkReason(error: unknown, secrets: readonly string[]): string {
  const code = safeErrorCode(error);
  if (code) return `network_error: ${code}`;
  if (error instanceof Error) {
    const message = sanitizeReason(error.message, secrets);
    if (message) return `network_error: ${message}`;
    if (error.name) return `network_error: ${error.name}`;
  }
  return 'network_error';
}

function createReadySearch<Name extends WebId, E, P extends JsonObject>(
  descriptor: WebProviderDescriptor<Name, E, P>,
  plan: ProviderPlan<Name, P>,
  secrets: readonly string[],
  timeoutMs: number,
): ReadySearch {
  const name = descriptor.name;
  const adapter = descriptor.web;
  const alwaysIncludeReqId = adapter.capabilities.requestId === 'alwaysSafe';

  return {
    provider: name,
    async search(ctx: TransportContext): Promise<ExecutedVO> {
      const stats: MutableStats = createEmptyStats(plan.coefficient, plan.time);
      stats.requested = plan.count;
      const start = performance.now();

      const makeFailure = (kind: FailureKind, reason: string): ExecutedVO => {
        stats.elapsed_ms = Math.round(performance.now() - start);
        return {
          status: 'failed',
          provider: name,
          failure: {
            provider: name,
            kind,
            http_status: stats.http_status,
            reason,
          },
          stats: freezeStats(stats),
        };
      };

      let request: [string, RequestInit];
      try {
        request = adapter.buildRequest(plan, ctx);
      } catch (error) {
        const detail = error instanceof Error ? sanitizeReason(error.message, secrets) : undefined;
        return makeFailure('request_error', detail ? `request_error: ${detail}` : 'request_error');
      }

      let response: Response;
      try {
        const [url, init] = request;
        response = await ctx.fetch(url, { ...init, redirect: 'manual' });
      } catch (error) {
        if (ctx.signal.aborted) return makeFailure('timeout', `timeout (${timeoutMs}ms)`);
        return makeFailure('network_error', safeNetworkReason(error, secrets));
      }

      stats.http_status = response.status;
      const headerRequestId = extractHeaderRequestId(response.headers, secrets);

      if (response.status !== 200) {
        await response.body?.cancel().catch(() => {});
        if (isRedirectStatus(response.status)) {
          return makeFailure('http_error', formatHttpError(response.status));
        }
        return makeFailure(
          'http_error',
          formatHttpError(response.status, headerRequestId, {
            alwaysIncludeRequestId: alwaysIncludeReqId,
          }),
        );
      }

      let body: unknown;
      try {
        body = await response.json();
      } catch {
        if (ctx.signal.aborted) return makeFailure('timeout', `timeout (${timeoutMs}ms)`);
        return makeFailure(
          'invalid_json',
          alwaysIncludeReqId
            ? `invalid_json; request_id=${headerRequestId ?? 'unknown'}`
            : headerRequestId
              ? `invalid_json; request_id=${headerRequestId}`
              : 'invalid_json',
        );
      }

      try {
        const list = adapter.extractRows(
          { status: response.status, safeRequestId: headerRequestId, body },
          plan,
        );
        stats.received = list.length;
        const votes = new Map<string, VoteVO>();
        for (const [index, item] of list.entries()) {
          const row = asRecord(item);
          const url = URL.parse(asText(row.url));
          if (
            !url ||
            (url.protocol !== 'https:' && url.protocol !== 'http:') ||
            url.username ||
            url.password ||
            !url.hostname.replace(/\.$/u, '')
          ) {
            dropStat(stats, 'invalid_url');
            continue;
          }
          const host = url.hostname.replace(/\.$/u, '');
          const hitFields = adapter.mapHit(row, plan.filters.snippetMaxChars);
          const reason = rejectRow(plan.filters, plan.dateCheck, url, host, hitFields);
          if (reason) {
            dropStat(stats, reason);
            continue;
          }
          const key = canonicalUrl(url);
          if (votes.has(key)) {
            stats.duplicates++;
            continue;
          }
          const sourceRank = index + 1;
          votes.set(key, {
            canonicalUrl: key,
            host,
            hit: { url: url.href, ...hitFields },
            provider: name,
            source_rank: sourceRank,
            contribution: plan.coefficient / (60 + sourceRank),
          });
        }
        if (list.length > 0 && stats.dropped_by_reason.invalid_url === list.length) {
          throw new ResponseError('invalid_response', 'all result URLs invalid', {
            requestId: headerRequestId,
          });
        }
        stats.accepted = votes.size;
        stats.elapsed_ms = Math.round(performance.now() - start);
        return {
          status: 'ok',
          provider: name,
          votes: Array.from(votes.values()),
          stats: freezeStats(stats),
        };
      } catch (error) {
        if (error instanceof ResponseError) {
          const reqId = sanitizeRequestId(error.requestId, secrets) ?? headerRequestId;
          const reqIdText = alwaysIncludeReqId ? (reqId ?? 'unknown') : reqId;
          if (error.kind === 'upstream_error') {
            const codePart = error.code !== undefined ? ` (code=${error.code})` : '';
            const base = `upstream_error${codePart}`;
            return makeFailure(
              'upstream_error',
              reqIdText ? `${base}; request_id=${reqIdText}` : base,
            );
          }
          const detail = error.detail ? sanitizeReason(error.detail, secrets) : undefined;
          const base = detail ? `invalid_response: ${detail}` : 'invalid_response';
          return makeFailure(
            'invalid_response',
            reqIdText ? `${base}; request_id=${reqIdText}` : base,
          );
        }
        return makeFailure('invalid_response', 'invalid_response');
      }
    },
  };
}

export type PlannedEntry =
  | Readonly<{ kind: 'ready'; provider: WebId; ready: ReadySearch }>
  | Readonly<{ kind: 'skipped'; provider: WebId; outcome: OutcomeVO }>;

function prepareProvider<Name extends WebId, E, P extends JsonObject>(
  descriptor: WebProviderDescriptor<Name, E, P>,
  req: SearchRequestDTO,
  scope: 'single' | 'named' | 'all',
  getConfig: GetConfig,
  secrets: readonly string[],
): PlannedEntry {
  const name = descriptor.name;
  const tokens = req.scoped.get(name) ?? [];
  // 1. 显式专属参数解码：输入错误始终中止全批
  const extra = descriptor.web.decode(tokens, scope);

  const coefficient =
    req.selection.mode === 'fusion' ? (req.selection.coefficients.get(name) ?? 1) : 1;

  let configured = true;
  for (const envName of descriptor.requiredConfig) {
    const val = getConfig(envName)?.trim();
    if (!val) {
      configured = false;
    }
  }

  // 2. 纯规划：单家模式下任何规划/范围错误先于缺配置抛 PreflightError
  const planResult = descriptor.web.plan(req.common, extra, coefficient);
  if (!planResult.ready) {
    if (planResult.issue.kind === 'input' || req.selection.mode === 'single') {
      throw new PreflightError(planResult.issue.reason);
    }
    const skipReason: SkipReason = !configured
      ? 'not_configured'
      : (planResult.issue.skipReason ?? 'plan_failed');
    return {
      kind: 'skipped',
      provider: name,
      outcome: {
        status: 'skipped',
        provider: name,
        skip: { provider: name, reason: skipReason },
        stats: freezeStats(createEmptyStats(coefficient, null)),
      },
    };
  }

  if (!configured) {
    return {
      kind: 'skipped',
      provider: name,
      outcome: {
        status: 'skipped',
        provider: name,
        skip: { provider: name, reason: 'not_configured' },
        stats: freezeStats(createEmptyStats(coefficient, planResult.plan.time)),
      },
    };
  }

  return {
    kind: 'ready',
    provider: name,
    ready: createReadySearch(descriptor, planResult.plan, secrets, req.providerTimeoutMs),
  };
}

function prepareForWebId(
  name: WebId,
  req: SearchRequestDTO,
  scope: 'single' | 'named' | 'all',
  getConfig: GetConfig,
  secrets: readonly string[],
): PlannedEntry {
  switch (name) {
    case 'exa':
      return prepareProvider(getWebProvider('exa'), req, scope, getConfig, secrets);
    case 'keenable':
      return prepareProvider(getWebProvider('keenable'), req, scope, getConfig, secrets);
    case 'perplexity':
      return prepareProvider(getWebProvider('perplexity'), req, scope, getConfig, secrets);
    case 'epochal':
      return prepareProvider(getWebProvider('epochal'), req, scope, getConfig, secrets);
    case 'parallel':
      return prepareProvider(getWebProvider('parallel'), req, scope, getConfig, secrets);
    case 'brave':
      return prepareProvider(getWebProvider('brave'), req, scope, getConfig, secrets);
    case 'tavily':
      return prepareProvider(getWebProvider('tavily'), req, scope, getConfig, secrets);
    case 'anysearch':
      return prepareProvider(getWebProvider('anysearch'), req, scope, getConfig, secrets);
    case 'you':
      return prepareProvider(getWebProvider('you'), req, scope, getConfig, secrets);
    case 'tinyfish':
      return prepareProvider(getWebProvider('tinyfish'), req, scope, getConfig, secrets);
    case 'linkup':
      return prepareProvider(getWebProvider('linkup'), req, scope, getConfig, secrets);
    default: {
      const exhaustive: never = name;
      throw new Error(`未知网页渠道: ${String(exhaustive)}`);
    }
  }
}

export function prepareBatch(req: SearchRequestDTO, getConfig: GetConfig): readonly PlannedEntry[] {
  const scope: 'single' | 'named' | 'all' =
    req.selection.mode === 'single' ? 'single' : req.selection.origin;
  const secrets = collectConfiguredSecrets(getConfig);
  const entries: PlannedEntry[] = [];

  for (const name of req.selection.names) {
    entries.push(prepareForWebId(name, req, scope, getConfig, secrets));
  }

  return entries;
}
