import type { GetConfig } from '../config.js';
import { anysearchRequest } from '../providers/anysearch.js';
import { braveRequest } from '../providers/brave.js';
import { epochalRequest } from '../providers/epochal.js';
import { exaRequest } from '../providers/exa.js';
import { keenableRequest } from '../providers/keenable.js';
import { linkupRequest } from '../providers/linkup.js';
import { parallelRequest } from '../providers/parallel.js';
import { perplexityRequest } from '../providers/perplexity.js';
import {
  extractHeaderRequestId,
  formatHttpError,
  isRedirectStatus,
} from '../providers/safe-http.js';
import { tavilyRequest } from '../providers/tavily.js';
import { tinyfishRequest } from '../providers/tinyfish.js';
import { youRequest } from '../providers/you.js';
import type { Provider, Search } from './options.js';
import { type Plan, plan } from './plan.js';
import {
  REDACT_UPSTREAM_ERROR_PROVIDERS,
  ResponseError,
  type Vote,
  collect,
  counters,
  extractErrorMessage,
} from './results.js';

const requests = {
  anysearch: anysearchRequest,
  brave: braveRequest,
  epochal: epochalRequest,
  exa: exaRequest,
  keenable: keenableRequest,
  linkup: linkupRequest,
  parallel: parallelRequest,
  perplexity: perplexityRequest,
  tavily: tavilyRequest,
  tinyfish: tinyfishRequest,
  you: youRequest,
};

const REDACT_ERROR_BODY_PROVIDERS = new Set<Provider>([
  'keenable',
  'epochal',
  'parallel',
  'you',
  'tinyfish',
  'linkup',
]);

export type FailureKind =
  | 'http_error'
  | 'timeout'
  | 'network_error'
  | 'invalid_json'
  | 'upstream_error'
  | 'invalid_response'
  | 'request_error';

export interface ProviderFailure {
  provider: Provider;
  kind: FailureKind;
  http_status: number | null;
  reason: string;
}

export type SkipReason =
  | 'not_configured'
  | 'not_needed'
  | 'brave_date_range'
  | 'linkup_date_range'
  | 'plan_failed';

export interface ProviderSkip {
  provider: Provider;
  reason: SkipReason;
}

export type AdapterResult =
  | { ok: true; votes: Vote[]; fail: null; skipped: null }
  | { ok: false; votes: []; fail: ProviderFailure; skipped: null }
  | { ok: false; votes: []; fail: null; skipped: ProviderSkip };

const MAX_ERROR_BODY_BYTES = 4096;
const MAX_REASON_CHARS = 160;

function sanitizeReason(raw: string, secrets: string[]): string | undefined {
  let out = raw;
  for (const secret of secrets) {
    if (secret.length >= 4) out = out.replaceAll(secret, '[REDACTED]');
  }
  out = out
    .replace(/\bBearer\s+\S+/giu, 'Bearer [REDACTED]')
    .replace(
      /\b(?:api[_-]?key|token|secret|password|authorization|x-api-key|x-subscription-token)\s*[:=]\s*["']?[^\s"',;]+["']?/giu,
      '[REDACTED]',
    )
    .replace(/\b(?:sk|tvly|pplx|BSA|ek)[-_A-Za-z0-9]{8,}\b/gu, '[REDACTED]')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: strip non-printable control characters from upstream messages
    .replace(/[\u0000-\u001F\u007F]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!out) return undefined;
  const points = Array.from(out);
  return points.length > MAX_REASON_CHARS ? `${points.slice(0, MAX_REASON_CHARS).join('')}…` : out;
}

async function readSafeErrorMessage(
  response: Response,
  secrets: string[],
): Promise<string | undefined> {
  const reader = response.body?.getReader();
  if (!reader) return undefined;
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < MAX_ERROR_BODY_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = MAX_ERROR_BODY_BYTES - total;
      chunks.push(value.byteLength > remaining ? value.subarray(0, remaining) : value);
      total += Math.min(value.byteLength, remaining);
    }
  } catch {
    return undefined;
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (!total) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return undefined;
  }
  const message = extractErrorMessage(parsed);
  return message ? sanitizeReason(message, secrets) : undefined;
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

function safeNetworkReason(error: unknown, secrets: string[]): string {
  const code = safeErrorCode(error);
  if (code) return `network_error: ${code}`;
  if (error instanceof Error) {
    const message = sanitizeReason(error.message, secrets);
    if (message) return `network_error: ${message}`;
    if (error.name) return `network_error: ${error.name}`;
  }
  return 'network_error';
}

export function prepare(name: Provider, s: Search, getConfig: GetConfig, timeout: number) {
  const buildRequest = requests[name];
  const apiKey = getConfig(`PLATYPUS_${name.toUpperCase()}_API_KEY`)?.trim() ?? '';
  const configured = Boolean(apiKey);
  const secrets = apiKey ? [apiKey] : [];
  let p: Plan | undefined;
  let skipReason: SkipReason = 'not_needed';
  try {
    p = plan(name, s);
    if (p.time === null) {
      skipReason = name === 'linkup' ? 'linkup_date_range' : 'brave_date_range';
    }
  } catch (error) {
    if (s.mode === 'single') throw error;
    skipReason = 'plan_failed';
  }
  if (!configured) skipReason = 'not_configured';
  const info = {
    status: 'skipped' as 'ok' | 'failed' | 'skipped',
    reason: skipReason as string | null,
    http_status: null as number | null,
    elapsed_ms: 0,
    time: p?.time ?? null,
    coefficient: p?.coefficient ?? s.coefficients.get(name) ?? 1,
    requested: 0,
    ...counters(),
  };

  function fail(kind: FailureKind, reason: string): AdapterResult {
    info.status = 'failed';
    info.reason = reason;
    return {
      ok: false,
      votes: [],
      fail: {
        provider: name,
        kind,
        http_status: info.http_status,
        reason,
      },
      skipped: null,
    };
  }

  async function run(): Promise<AdapterResult> {
    if (!p || skipReason !== 'not_needed') {
      return { ok: false, votes: [], fail: null, skipped: { provider: name, reason: skipReason } };
    }
    const start = performance.now();
    const signal = AbortSignal.timeout(timeout);
    info.status = 'failed';
    info.reason = 'request_failed';
    info.requested = p.count;
    try {
      let request: [string, RequestInit];
      try {
        request = buildRequest(p.params, getConfig, signal);
      } catch (error) {
        const detail = error instanceof Error ? sanitizeReason(error.message, secrets) : undefined;
        return fail('request_error', detail ? `request_error: ${detail}` : 'request_error');
      }

      let response: Response;
      try {
        const [url, init] = request;
        response = await fetch(url, { ...init, redirect: 'manual' });
      } catch (error) {
        if (signal.aborted) return fail('timeout', `timeout (${timeout}ms)`);
        return fail('network_error', safeNetworkReason(error, secrets));
      }

      info.http_status = response.status;
      const headerRequestId = extractHeaderRequestId(response.headers);

      if (response.status !== 200) {
        if (isRedirectStatus(response.status)) {
          await response.body?.cancel().catch(() => {});
          return fail('http_error', formatHttpError(response.status));
        }
        // AnySearch and Keenable error bodies must never be read or returned.
        if (name === 'anysearch') {
          await response.body?.cancel().catch(() => {});
          return fail(
            'http_error',
            formatHttpError(response.status, headerRequestId, { alwaysIncludeRequestId: true }),
          );
        }
        if (REDACT_ERROR_BODY_PROVIDERS.has(name)) {
          await response.body?.cancel().catch(() => {});
          return fail('http_error', formatHttpError(response.status, headerRequestId));
        }
        const detail = await readSafeErrorMessage(response, secrets);
        return fail(
          'http_error',
          detail ? `HTTP ${response.status}: ${detail}` : `HTTP ${response.status}`,
        );
      }

      let body: unknown;
      try {
        body = await response.json();
      } catch {
        if (signal.aborted) return fail('timeout', `timeout (${timeout}ms)`);
        return fail(
          'invalid_json',
          name === 'anysearch'
            ? `invalid_json; request_id=${headerRequestId ?? 'unknown'}`
            : 'invalid_json',
        );
      }

      try {
        const votes = collect(p, s, body, info);
        info.status = 'ok';
        info.reason = null;
        return { ok: true, votes, fail: null, skipped: null };
      } catch (error) {
        if (error instanceof ResponseError) {
          if (name === 'anysearch') {
            const reqId = error.requestId ?? headerRequestId ?? 'unknown';
            if (error.kind === 'upstream_error') {
              const codePart = error.code !== undefined ? ` (code=${error.code})` : '';
              return fail('upstream_error', `upstream_error${codePart}; request_id=${reqId}`);
            }
            const base = error.detail ? `invalid_response: ${error.detail}` : 'invalid_response';
            return fail('invalid_response', `${base}; request_id=${reqId}`);
          }
          if (REDACT_UPSTREAM_ERROR_PROVIDERS.has(name)) {
            const reqId = error.requestId ?? headerRequestId;
            if (error.kind === 'upstream_error') {
              return fail(
                'upstream_error',
                reqId
                  ? `upstream_error (HTTP ${response.status}); request_id=${reqId}`
                  : `upstream_error (HTTP ${response.status})`,
              );
            }
            const base = error.detail ? `invalid_response: ${error.detail}` : 'invalid_response';
            return fail('invalid_response', reqId ? `${base}; request_id=${reqId}` : base);
          }
          const detail = error.detail ? sanitizeReason(error.detail, secrets) : undefined;
          return fail(error.kind, detail ? `${error.kind}: ${detail}` : error.kind);
        }
        return fail('invalid_response', 'invalid_response');
      }
    } finally {
      info.elapsed_ms = Math.round(performance.now() - start);
    }
  }

  return { name, info, run };
}
