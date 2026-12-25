import { domainToASCII } from 'node:url';
import { decodeHTML } from 'entities';
import type { GetConfig } from '../config.js';
import { parseOptions } from '../providers/arguments.js';

export const candidates = [
  'exa',
  'keenable',
  'perplexity',
  'epochal',
  'parallel',
  'brave',
  'tavily',
  'anysearch',
  'you',
  'tinyfish',
  'linkup',
] as const;
export type Provider = (typeof candidates)[number];

export const DEFAULT_PRIORITY_WEIGHTS: Record<Provider, number> = {
  exa: 2,
  keenable: 2,
  perplexity: 2,
  epochal: 2,
  parallel: 2,
  brave: 1,
  tavily: 1,
  anysearch: 1,
  you: 1,
  tinyfish: 1,
  linkup: 1,
};

export const DEFAULT_RRF_COEFFICIENTS: Record<Provider, number> = {
  exa: 1.5,
  keenable: 1.5,
  perplexity: 1.5,
  epochal: 1.5,
  parallel: 1.5,
  brave: 1.0,
  tavily: 1.0,
  you: 0.8,
  anysearch: 0.5,
  tinyfish: 0.5,
  linkup: 0.5,
};

function provider(value: string): Provider {
  if (candidates.includes(value as Provider)) return value as Provider;
  throw new Error(`--provider 仅支持 all 或以下渠道: ${candidates.join(', ')}`);
}

function weights(config: GetConfig, name: string) {
  const raw = config(name);
  const values = new Map<Provider, number>();
  if (raw === undefined || !raw.trim()) return values;
  try {
    const entries: unknown = JSON.parse(raw);
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw new Error();
    for (const [key, value] of Object.entries(entries)) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error();
      values.set(provider(key), value);
    }
  } catch {
    throw new Error(`${name} 必须为支持的渠道名到正数的 JSON 对象`);
  }
  return values;
}

function selection(value: unknown, config: GetConfig) {
  if (value === undefined) {
    const priority = weights(config, 'PLATYPUS_PRIORITY');
    const names = candidates
      .map((name) => ({
        name,
        weight: priority.get(name) ?? DEFAULT_PRIORITY_WEIGHTS[name],
        tie: Math.random(),
      }))
      .sort((a, b) => b.weight - a.weight || a.tie - b.tie)
      .map(({ name }) => name);
    return { mode: 'priority', names };
  }
  const names =
    value === 'all'
      ? [...candidates]
      : String(value)
          .split(',')
          .map((v) => provider(v.trim()));
  if (new Set(names).size !== names.length) throw new Error('--provider 不允许重复渠道');
  return { mode: names.length > 1 ? 'fusion' : 'single', names };
}

function positive(value: unknown, name: string, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new Error(`--${name} 必须为 1-${max} 的整数`);
  }
  return value;
}

function literal(value: unknown, name: string) {
  if (value === undefined) return;
  if (typeof value !== 'string' || !value.trim()) throw new Error(`--${name} 必须为非空文本`);
  return value;
}

export function display(text: string) {
  return decodeHTML(text).normalize('NFC').replace(/\s+/gu, ' ').trim();
}

function domain(value: unknown) {
  if (typeof value === 'string' && !/[\s\\/:?@#%*]/u.test(value)) {
    const ascii = domainToASCII(value).replace(/\.$/u, '');
    if (
      ascii.length <= 253 &&
      ascii.split('.').every((s) => /^(?!-)[a-z0-9-]{1,63}(?<!-)$/u.test(s))
    )
      return ascii;
  }
  throw new Error('需要有效主机名，不接受协议、端口、路径或通配符');
}

function domains(value: unknown, name: string) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.length || value.length > 20)
    throw new Error(`--${name} 必须为 1-20 项主机名 JSON 数组`);
  return [...new Set(value.map(domain))];
}

export function matches(host: string, list: string[]) {
  return list.some((d) => host === d || host.endsWith(`.${d}`));
}

function sitePath(value: unknown) {
  const raw = literal(value, 'site_path');
  if (!raw) return;
  const index = raw.indexOf('/');
  if (
    index < 1 ||
    /[\\?#*\s]/u.test(raw) ||
    raw.split('/').some((part) => /^(?:\.|%2e){1,2}$/iu.test(part))
  ) {
    throw new Error('--site_path 需要 主机/路径，不接受查询、片段、通配符或点段');
  }
  const host = domain(raw.slice(0, index));
  const path = new URL(`https://${host}${raw.slice(index)}`).pathname.replace(/\/+$/u, '');
  return { host, path };
}

export function validDay(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day) || day.startsWith('0000')) return false;
  const date = new Date(day);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(day);
}

function shift(day: string | undefined, delta: number) {
  if (!day) return;
  if (!validDay(day)) throw new Error('--after / --before 需要有效日期 YYYY-MM-DD');
  const result = new Date(Date.parse(day) + delta * 86400000).toISOString().slice(0, 10);
  if (!validDay(result)) throw new Error('时间边界溢出');
  return result;
}

export function parseSearch(
  args: string[],
  config: GetConfig,
  today = new Date().toISOString().slice(0, 10),
) {
  const {
    provider: requested,
    search,
    limit = 5,
    include_domains,
    exclude_domains,
    snippet_max_chars = 1000,
    title_contains,
    url_contains,
    site_path,
    max_per_host,
    after,
    before,
    ...extra
  } = parseOptions(args, 'search', [
    'provider',
    'title_contains',
    'url_contains',
    'site_path',
    'after',
    'before',
  ]);
  const { mode, names } = selection(requested, config);
  const keys = Object.keys(extra);
  if (keys.length && mode !== 'single')
    throw new Error(
      `优先级和多渠道模式只支持交集字段：--${keys.join('、--')} 仅可在 --provider 指定单一渠道时透传`,
    );
  const include = domains(include_domains, 'include_domains');
  const exclude = domains(exclude_domains, 'exclude_domains');
  const site = sitePath(site_path);
  if (
    (include.length && include.every((d) => matches(d, exclude))) ||
    (site && (matches(site.host, exclude) || (include.length && !matches(site.host, include))))
  ) {
    throw new Error('域名或站点路径条件互斥');
  }
  const title = display(literal(title_contains, 'title_contains') ?? '').toLowerCase();
  if (title_contains !== undefined && !title) throw new Error('--title_contains 不能是空标题');
  const start = literal(after, 'after');
  const end = literal(before, 'before');
  const lower = shift(start, 1);
  const upper = shift(end, -1);
  if (lower && upper && lower > upper) throw new Error('--after 和 --before 之间没有可选日期');
  return {
    mode,
    names,
    extra,
    query: search as string,
    limit: positive(limit, 'limit', 50),
    include,
    exclude,
    site,
    title,
    url: literal(url_contains, 'url_contains'),
    snippet: positive(snippet_max_chars, 'snippet_max_chars'),
    perHost: max_per_host === undefined ? undefined : positive(max_per_host, 'max_per_host'),
    dates: { start, end, lower, upper, today },
    coefficients: (() => {
      const map = new Map<Provider, number>();
      if (mode !== 'fusion') return map;
      for (const name of candidates) map.set(name, DEFAULT_RRF_COEFFICIENTS[name]);
      for (const [key, val] of weights(config, 'PLATYPUS_RRF_COEFFICIENTS')) map.set(key, val);
      return map;
    })(),
  };
}
export type Search = ReturnType<typeof parseSearch>;
