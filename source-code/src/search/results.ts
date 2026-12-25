import { safeRequestId } from '../providers/safe-http.js';
import { type Provider, type Search, display, matches, validDay } from './options.js';
import type { Plan } from './plan.js';

export { safeRequestId };

export const REDACT_UPSTREAM_ERROR_PROVIDERS = new Set<Provider>([
  'epochal',
  'parallel',
  'you',
  'tinyfish',
  'linkup',
]);

type Row = Record<string, unknown>;
function record(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {};
}
function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

export class ResponseError extends Error {
  readonly kind: 'upstream_error' | 'invalid_response';
  readonly detail?: string;
  readonly code?: number;
  readonly requestId?: string;

  constructor(
    kind: 'upstream_error' | 'invalid_response',
    detail?: string,
    extra?: { code?: number; requestId?: string },
  ) {
    super(detail ?? kind);
    this.kind = kind;
    this.detail = detail;
    this.code = extra?.code;
    this.requestId = extra?.requestId;
  }
}

export function extractErrorMessage(body: unknown): string | undefined {
  const root = record(body);
  const candidates: unknown[] = [];
  if (typeof root.error === 'string') {
    candidates.push(root.error);
  } else if (root.error && typeof root.error === 'object' && !Array.isArray(root.error)) {
    const err = root.error as Row;
    candidates.push(err.message, err.detail, err.code);
  }
  if (typeof root.detail === 'string') {
    candidates.push(root.detail);
  } else if (root.detail && typeof root.detail === 'object' && !Array.isArray(root.detail)) {
    const detail = root.detail as Row;
    candidates.push(detail.error, detail.message);
  }
  candidates.push(root.message);
  for (const candidate of candidates) {
    const value = text(candidate);
    if (value) return value;
  }
  return undefined;
}

function rows(p: Plan, body: unknown): unknown[] {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ResponseError('invalid_response', 'unexpected response body');
  }
  const root = body as Row;
  let list = root.results;
  if (p.name === 'anysearch') {
    const requestId = safeRequestId(root.request_id);
    if (root.code !== 0) {
      const code =
        typeof root.code === 'number' && Number.isFinite(root.code) ? root.code : undefined;
      throw new ResponseError('upstream_error', undefined, { code, requestId });
    }
    if (root.error) {
      throw new ResponseError('upstream_error', undefined, { requestId });
    }
    list = record(root.data).results;
  } else if (p.name === 'parallel' && root.type === 'error') {
    throw new ResponseError('upstream_error', undefined, {
      requestId: safeRequestId(root.request_id),
    });
  } else if (root.error) {
    if (REDACT_UPSTREAM_ERROR_PROVIDERS.has(p.name)) {
      throw new ResponseError('upstream_error', undefined, {
        requestId: safeRequestId(root.request_id),
      });
    }
    throw new ResponseError('upstream_error', extractErrorMessage(root));
  }
  if (p.name === 'brave') {
    const block = p.params.result_filter === 'news' ? 'news' : 'web';
    list = record(root[block]).results;
    if (root[block] === undefined && record(root.query).more_results_available === false) return [];
  } else if (p.name === 'you') {
    list = record(root.results).web;
  }
  if (!Array.isArray(list)) {
    throw new ResponseError('invalid_response', 'missing results array');
  }
  return list;
}

function fields(name: Provider, row: Row, max: number) {
  const title = display(text(name === 'linkup' ? row.name : row.title)) || null;
  let snippet = text(row.snippet);
  let date = row.published_at;
  switch (name) {
    case 'brave':
      snippet = display(text(row.description).replace(/<\/?[a-z][^<>]*>/giu, ''));
      date = row.page_age;
      break;
    case 'exa': {
      const highlights = Array.isArray(row.highlights)
        ? row.highlights.map(text).filter(Boolean).join(' … ')
        : '';
      snippet = highlights || text(row.text);
      date = row.publishedDate;
      break;
    }
    case 'linkup':
      snippet = text(row.content);
      date = row.publishedAt;
      break;
    case 'parallel':
      snippet = Array.isArray(row.excerpts)
        ? row.excerpts.map(text).filter(Boolean).join('\n\n')
        : '';
      date = row.publish_date;
      break;
    case 'perplexity':
      date = row.date;
      break;
    case 'tavily':
      snippet = text(row.content);
      date = row.published_date;
      break;
    case 'tinyfish':
      date = row.date;
      break;
    case 'you': {
      const contents = record(row.contents);
      const highlights = Array.isArray(contents.highlights)
        ? contents.highlights.map(text).filter(Boolean).join('\n\n')
        : '';
      const snippets = Array.isArray(row.snippets)
        ? row.snippets.map(text).filter(Boolean).join(' … ')
        : '';
      snippet = highlights || snippets || text(row.description);
      date = row.page_age;
      break;
    }
  }
  const points = Array.from(snippet);
  return {
    title,
    snippet: points.slice(0, max).join('') || null,
    truncated: points.length > max,
    published_at: text(date) || null,
  };
}

function utcDay(value: string | null) {
  if (
    !value ||
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)$/iu.test(
      value,
    ) ||
    !validDay(value.slice(0, 10))
  )
    return;
  const time = Date.parse(value);
  if (Number.isFinite(time)) return new Date(time).toISOString().slice(0, 10);
}

function calendarDay(value: string | null) {
  if (!value) return;
  const utc = utcDay(value);
  if (utc) return utc;
  if (/^\d{4}-\d\d-\d\d$/u.test(value) && validDay(value)) return value;
  if (
    /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/iu.test(value) &&
    validDay(value.slice(0, 10))
  ) {
    return value.slice(0, 10);
  }
}

function reject(
  s: Search,
  name: Provider,
  url: URL,
  host: string,
  data: ReturnType<typeof fields>,
) {
  if (s.include.length && !matches(host, s.include)) return 'include_domains';
  if (matches(host, s.exclude)) return 'exclude_domains';
  if (
    s.site &&
    (host !== s.site.host ||
      (url.pathname !== s.site.path && !url.pathname.startsWith(`${s.site.path}/`)))
  )
    return 'site_path';
  if (s.title && !data.title?.toLowerCase().includes(s.title))
    return data.title ? 'title_contains' : 'missing_title';
  if (s.url && !url.href.includes(s.url)) return 'url_contains';
  if (name === 'anysearch' && (s.dates.start || s.dates.end)) {
    const day = utcDay(data.published_at);
    if (!day) return 'unknown_date';
    if ((s.dates.start && day <= s.dates.start) || (s.dates.end && day >= s.dates.end))
      return 'outside_dates';
  }
  if (name === 'parallel' && s.dates.end) {
    const day = calendarDay(data.published_at);
    if (!day) return 'unknown_date';
    if ((s.dates.start && day <= s.dates.start) || day >= s.dates.end) return 'outside_dates';
  }
  if (name === 'you' && (s.dates.start || s.dates.end) && !(s.dates.lower && s.dates.upper)) {
    const day = calendarDay(data.published_at);
    if (!day) return 'unknown_date';
    if ((s.dates.start && day <= s.dates.start) || (s.dates.end && day >= s.dates.end))
      return 'outside_dates';
  }
  if (name === 'linkup' && s.dates.lower && s.dates.upper && s.dates.lower === s.dates.upper) {
    const day = calendarDay(data.published_at);
    if (!day) return 'unknown_date';
    if (day !== s.dates.lower) return 'outside_dates';
  }
}

export function canonical(url: URL) {
  const key = new URL(url);
  key.hostname = key.hostname.replace(/\.$/u, '');
  if (!/^#[!/]/u.test(key.hash)) key.hash = '';
  // Avoid re-encoding retained parameters (e.g. %20 vs +), especially on signed links.
  const keys = Array.from(key.searchParams.keys());
  if (
    !keys.some((k) => /signature|^(?:sig|token|policy|expires|auth|x-amz-.+|x-goog-.+)$/iu.test(k))
  ) {
    key.search = key.search
      .slice(1)
      .split('&')
      .filter((pair) => {
        const name = new URLSearchParams(pair).keys().next().value ?? '';
        return !/^(?:utm_.*|gclid|fbclid)$/iu.test(name);
      })
      .join('&');
  }
  return key.href;
}

export interface Vote {
  key: string;
  host: string;
  data: ReturnType<typeof fields> & { url: string };
  provider: Provider;
  source_rank: number;
  contribution: number;
}

export function counters() {
  return {
    received: 0,
    filtered: 0,
    dropped_by_reason: {} as Record<string, number>,
    duplicates: 0,
    accepted: 0,
  };
}
type Counts = ReturnType<typeof counters>;
function drop(stats: Counts, reason: string) {
  stats.filtered++;
  stats.dropped_by_reason[reason] = (stats.dropped_by_reason[reason] ?? 0) + 1;
}

export function collect(p: Plan, s: Search, body: unknown, stats: Counts) {
  const list = rows(p, body);
  stats.received = list.length;
  const votes = new Map<string, Vote>();
  for (const [index, item] of list.entries()) {
    const row = record(item);
    const url = URL.parse(text(row.url));
    if (
      !url ||
      !['https:', 'http:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      !url.hostname.replace(/\.$/u, '')
    ) {
      drop(stats, 'invalid_url');
      continue;
    }
    const host = url.hostname.replace(/\.$/u, '');
    const data = fields(p.name, row, s.snippet);
    const reason = reject(s, p.name, url, host, data);
    if (reason) {
      drop(stats, reason);
      continue;
    }
    const key = canonical(url);
    if (votes.has(key)) {
      stats.duplicates++;
      continue;
    }
    votes.set(key, {
      key,
      host,
      data: { url: url.href, ...data },
      provider: p.name,
      source_rank: index + 1,
      contribution: p.coefficient / (60 + index + 1),
    });
  }
  if (list.length && stats.dropped_by_reason.invalid_url === list.length) {
    throw new ResponseError('invalid_response', 'all result URLs invalid');
  }
  stats.accepted = votes.size;
  return Array.from(votes.values());
}

export function fuse(s: Search, votes: Vote[], stats: Record<string, Counts>) {
  const groups = new Map<string, Vote[]>();
  for (const vote of votes) {
    const group = groups.get(vote.key);
    if (group) group.push(vote);
    else groups.set(vote.key, [vote]);
  }
  const ranked = Array.from(groups.values(), (group) => {
    const best = group.reduce((a, b) => (a.source_rank <= b.source_rank ? a : b));
    const score = group.reduce((total, v) => total + v.contribution, 0);
    return { group, best, score };
  }).sort(
    (a, b) =>
      b.score - a.score ||
      a.best.source_rank - b.best.source_rank ||
      (a.best.key < b.best.key ? -1 : 1),
  );
  const hosts = new Map<string, number>();
  const results = [];
  for (const { group, best, score } of ranked) {
    const used = hosts.get(best.host) ?? 0;
    if (s.perHost && used >= s.perHost) {
      for (const vote of group) {
        const count = stats[vote.provider];
        if (count) {
          drop(count, 'max_per_host');
          count.accepted--;
        }
      }
      continue;
    }
    hosts.set(best.host, used + 1);
    results.push({
      rank: results.length + 1,
      score: s.mode === 'fusion' ? score : null,
      ...best.data,
      published_at:
        best.data.published_at ?? group.find((v) => v.data.published_at)?.data.published_at ?? null,
      providers: group.map((v) => v.provider),
      source_ranks: Object.fromEntries(group.map((v) => [v.provider, v.source_rank])),
    });
    if (results.length === s.limit) break;
  }
  return { results, unique_candidates: groups.size };
}
