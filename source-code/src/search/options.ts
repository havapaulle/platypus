import { CLI_COMMAND } from '../command.js';
import type { GetConfig } from '../config.js';
import {
  DEFAULT_RRF_COEFFICIENTS,
  WEB_PROVIDER_IDS,
  isSpecialProvider,
  isWebProvider,
} from '../providers/registry.js';
import { parseDateWindow } from './date.js';
import { display, matchesDomain, normalizeDomain, parseSitePath } from './filter.js';
import {
  type AIRequestDTO,
  type CliArgument,
  type CommonDTO,
  PreflightError,
  type SearchRequestDTO,
  type Selection,
  type WebId,
} from './types.js';

const COMMON_FLAGS = new Set([
  'provider',
  'search',
  'limit',
  'include_domains',
  'exclude_domains',
  'snippet_max_chars',
  'title_contains',
  'url_contains',
  'site_path',
  'max_per_host',
  'after',
  'before',
  'between',
]);

function parsePositiveInt(raw: string, flag: string, max = Number.MAX_SAFE_INTEGER): number {
  if (!/^\d+$/u.test(raw)) {
    throw new PreflightError(`--${flag} 必须为 1-${max} 的整数`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new PreflightError(`--${flag} 必须为 1-${max} 的整数`);
  }
  return value;
}

function parseCoefficients(config: GetConfig): Map<WebId, number> {
  const map = new Map<WebId, number>();
  for (const id of WEB_PROVIDER_IDS) {
    map.set(id, DEFAULT_RRF_COEFFICIENTS[id]);
  }
  const raw = config('PLATYPUS_RRF_COEFFICIENTS');
  if (raw === undefined || !raw.trim()) return map;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new PreflightError('PLATYPUS_RRF_COEFFICIENTS 必须为支持的渠道名到正数的 JSON 对象');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new PreflightError('PLATYPUS_RRF_COEFFICIENTS 必须为支持的渠道名到正数的 JSON 对象');
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (!isWebProvider(key) || typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new PreflightError('PLATYPUS_RRF_COEFFICIENTS 必须为支持的渠道名到正数的 JSON 对象');
    }
    map.set(key, value);
  }
  return map;
}

function parseProviderSelection(raw: string | undefined, config: GetConfig): Selection {
  if (raw === undefined || !raw.trim()) {
    throw new PreflightError(
      [
        '缺少必填参数 --provider（单渠道 / 逗号多渠道 / all）。示例：',
        `  单渠道: ${CLI_COMMAND} --provider exa --search '关键词'`,
        `  多渠道: ${CLI_COMMAND} --provider exa,tavily --search '关键词'`,
        `  全渠道: ${CLI_COMMAND} --provider all --search '关键词'`,
        `支持的统一网页渠道: ${WEB_PROVIDER_IDS.join(', ')}`,
      ].join('\n'),
    );
  }
  const trimmed = raw.trim();
  if (trimmed === 'all') {
    return {
      mode: 'fusion',
      origin: 'all',
      names: [...WEB_PROVIDER_IDS],
      coefficients: parseCoefficients(config),
    };
  }
  const parts = trimmed.split(',');
  const names: WebId[] = [];
  const seen = new Set<WebId>();
  for (const part of parts) {
    const item = part.trim();
    if (!item) {
      throw new PreflightError('--provider 包含空渠道名');
    }
    if (item === 'all') {
      throw new PreflightError('--provider all 不能与其他渠道混用');
    }
    if (isSpecialProvider(item)) {
      throw new PreflightError(
        `${item} 为特殊显式渠道，不进入统一网页搜索；请使用: ${CLI_COMMAND} search ${item} --query <文本>`,
      );
    }
    if (!isWebProvider(item)) {
      throw new PreflightError(
        `--provider 仅支持 all 或以下网页渠道: ${WEB_PROVIDER_IDS.join(', ')}`,
      );
    }
    if (seen.has(item)) {
      throw new PreflightError(`--provider 不允许重复渠道: ${item}`);
    }
    seen.add(item);
    names.push(item);
  }
  if (names.length === 1) {
    return { mode: 'single', names: [names[0] as WebId] };
  }
  return {
    mode: 'fusion',
    origin: 'named',
    names,
    coefficients: parseCoefficients(config),
  };
}

function parseDomainInputs(raws: readonly string[], flag: string): readonly string[] {
  if (!raws.length) return [];
  const hasJson = raws.some((item) => item.trim().startsWith('['));
  if (hasJson) {
    if (raws.length > 1) {
      throw new PreflightError(`--${flag} 不能混用 JSON 数组与重复选项写法`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raws[0] as string);
    } catch {
      throw new PreflightError(`--${flag} 无效的 JSON 数组`);
    }
    if (!Array.isArray(parsed) || !parsed.length || parsed.length > 20) {
      throw new PreflightError(`--${flag} 必须为 1-20 项主机名数组`);
    }
    if (parsed.some((item) => typeof item !== 'string')) {
      throw new PreflightError(`--${flag} 数组项必须为字符串主机名`);
    }
    return [...new Set((parsed as string[]).map(normalizeDomain))];
  }
  if (raws.length > 20) {
    throw new PreflightError(`--${flag} 最多支持 20 项主机名`);
  }
  return [...new Set(raws.map(normalizeDomain))];
}

export function parseSearchRequest(
  args: readonly string[],
  config: GetConfig,
  options: {
    providerTimeoutMs: number;
    ai: AIRequestDTO;
    today?: string;
  },
): SearchRequestDTO {
  const scalars = new Map<string, string>();
  const includeDomainRaws: string[] = [];
  const excludeDomainRaws: string[] = [];
  const scoped = new Map<WebId, CliArgument[]>();

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (!token || !token.startsWith('--') || token === '--') {
      throw new PreflightError(`无效参数: ${token ?? ''}`);
    }
    const eqIndex = token.indexOf('=');
    const name = eqIndex === -1 ? token.slice(2) : token.slice(2, eqIndex);
    if (!name || name === 'help') {
      throw new PreflightError(`无效参数: ${token}`);
    }

    const dotIndex = name.indexOf('.');
    if (dotIndex !== -1) {
      const prefix = name.slice(0, dotIndex);
      const fieldPath = name.slice(dotIndex + 1);
      if (!isWebProvider(prefix)) {
        throw new PreflightError(`未知渠道专属参数前缀: --${name}`);
      }
      if (!fieldPath) {
        throw new PreflightError(`缺少专属参数字段名: --${name}`);
      }
      let raw: string | undefined;
      if (eqIndex !== -1) {
        raw = token.slice(eqIndex + 1);
      } else if (i + 1 < args.length && !args[i + 1]?.startsWith('--')) {
        raw = args[++i];
      }
      const list = scoped.get(prefix) ?? [];
      list.push({ path: fieldPath, raw, position: i });
      scoped.set(prefix, list);
      continue;
    }

    if (!COMMON_FLAGS.has(name)) {
      throw new PreflightError(
        `未知参数: --${name}（渠道专属参数请使用 --<渠道>.<字段> 格式，如 --exa.type neural）`,
      );
    }

    let raw: string | undefined;
    if (eqIndex !== -1) {
      raw = token.slice(eqIndex + 1);
    } else if (i + 1 < args.length && !args[i + 1]?.startsWith('--')) {
      raw = args[++i];
    }
    if (raw === undefined) {
      throw new PreflightError(`缺少参数值: --${name}`);
    }

    if (name === 'include_domains') {
      includeDomainRaws.push(raw);
    } else if (name === 'exclude_domains') {
      excludeDomainRaws.push(raw);
    } else {
      if (scalars.has(name)) {
        throw new PreflightError(`重复参数: --${name}`);
      }
      scalars.set(name, raw);
    }
  }

  const selection = parseProviderSelection(scalars.get('provider'), config);

  const query = scalars.get('search');
  if (!query || !query.trim()) {
    throw new PreflightError('缺少搜索词: --search <文本>');
  }

  // 校验专属参数归属：禁止未选择渠道或 all 携带专属参数
  const selectedSet = new Set<WebId>(selection.names);
  for (const [provider, tokens] of scoped.entries()) {
    if (selection.mode === 'fusion' && selection.origin === 'all') {
      throw new PreflightError(
        `--provider all 不允许渠道专属参数: --${provider}.${tokens[0]?.path ?? ''}`,
      );
    }
    if (!selectedSet.has(provider)) {
      throw new PreflightError(
        `--${provider}.${tokens[0]?.path ?? ''} 所属渠道未在 --provider 中选择`,
      );
    }
  }

  const limitRaw = scalars.get('limit');
  const limit = limitRaw === undefined ? 5 : parsePositiveInt(limitRaw, 'limit', 50);

  const snippetRaw = scalars.get('snippet_max_chars');
  const snippetMaxChars =
    snippetRaw === undefined ? 1000 : parsePositiveInt(snippetRaw, 'snippet_max_chars');

  const maxPerHostRaw = scalars.get('max_per_host');
  const maxPerHost =
    maxPerHostRaw === undefined ? undefined : parsePositiveInt(maxPerHostRaw, 'max_per_host');

  const include = parseDomainInputs(includeDomainRaws, 'include_domains');
  const exclude = parseDomainInputs(excludeDomainRaws, 'exclude_domains');
  const sitePathRaw = scalars.get('site_path');
  const site = sitePathRaw === undefined ? undefined : parseSitePath(sitePathRaw);

  if (
    (include.length && include.every((d) => matchesDomain(d, exclude))) ||
    (site &&
      (matchesDomain(site.host, exclude) || (include.length && !matchesDomain(site.host, include))))
  ) {
    throw new PreflightError('域名或站点路径条件互斥');
  }

  const titleRaw = scalars.get('title_contains');
  let titleContains: string | undefined;
  if (titleRaw !== undefined) {
    if (!titleRaw.trim()) throw new PreflightError('--title_contains 必须为非空文本');
    const normalized = display(titleRaw).toLowerCase();
    if (!normalized) throw new PreflightError('--title_contains 不能是空标题');
    titleContains = normalized;
  }

  const urlContains = scalars.get('url_contains');
  if (urlContains !== undefined && !urlContains.trim()) {
    throw new PreflightError('--url_contains 必须为非空文本');
  }

  const dates = parseDateWindow(
    {
      after: scalars.get('after'),
      before: scalars.get('before'),
      between: scalars.get('between'),
    },
    options.today,
  );

  const common: CommonDTO = {
    query,
    limit,
    snippetMaxChars,
    maxPerHost,
    titleContains,
    urlContains,
    domains: { include, exclude, site },
    dates,
  };

  return {
    selection,
    common,
    scoped,
    providerTimeoutMs: options.providerTimeoutMs,
    ai: options.ai,
  };
}
