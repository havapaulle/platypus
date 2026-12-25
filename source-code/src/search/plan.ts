import { type Provider, type Search, matches } from './options.js';

function mdy(day: string) {
  return `${day.slice(5, 7)}/${day.slice(8)}/${day.slice(0, 4)}`;
}

function dates(name: Provider, { start, end, lower, upper, today }: Search['dates']) {
  const params: Record<string, string | boolean> = {};
  if (!start && !end) return params;
  switch (name) {
    case 'brave': {
      const from = lower ?? '1970-01-01';
      const to = upper ?? today;
      if (from > to) return null;
      params.freshness = `${from}to${to}`;
      break;
    }
    case 'epochal':
      if (lower) params.published_after = `${lower}T00:00:00Z`;
      if (upper) params.published_before = `${upper}T23:59:59Z`;
      break;
    case 'exa':
      if (lower) params.startPublishedDate = `${lower}T00:00:00.000Z`;
      if (upper) params.endPublishedDate = `${upper}T23:59:59.999Z`;
      break;
    case 'keenable':
      if (lower) params.published_after = lower;
      if (upper) params.published_before = upper;
      break;
    case 'linkup': {
      if ((lower && lower <= '1970-01-01') || (upper && upper <= '1970-01-01')) return null;
      // Linkup 要求 fromDate 严格早于 toDate，同日窗口只下推 toDate 并本地精筛。
      if (lower && upper && lower === upper) {
        params.toDate = upper;
      } else {
        if (lower) params.fromDate = lower;
        if (upper) params.toDate = upper;
      }
      break;
    }
    case 'perplexity':
      if (lower) params.search_after_date_filter = mdy(lower);
      if (end) params.search_before_date_filter = mdy(end);
      break;
    case 'tavily':
      if (start) params.start_date = start;
      if (end) params.end_date = end;
      params.filter_by_published_date = true;
      break;
    case 'tinyfish':
      if (lower) params.after_date = lower;
      if (upper) params.before_date = upper;
      break;
    case 'you':
      if (lower && upper) params.freshness = `${lower}to${upper}`;
      break;
  }
  return params;
}

function braveSiteQuery(query: string, domains: string[]): string {
  if (!domains.length) return query;
  const clause =
    domains.length === 1
      ? `site:${domains[0]}`
      : `(${domains.map((d) => `site:${d}`).join(' OR ')})`;
  const combined = `${query} ${clause}`;
  return combined.length <= 400 ? combined : query;
}

export function plan(name: Provider, s: Search) {
  const time = dates(name, s.dates);
  if (!time && s.mode === 'single') {
    if (name === 'linkup') throw new Error('Linkup 日期必须晚于 1970-01-01');
    throw new Error('Brave 单边日期超过哨兵范围（1970-01-01 / 今天 UTC）');
  }
  const hasDates = Boolean(s.dates.start || s.dates.end);
  const localTime =
    (name === 'anysearch' && hasDates) ||
    (name === 'parallel' && Boolean(s.dates.end)) ||
    (name === 'you' && hasDates && !(s.dates.lower && s.dates.upper)) ||
    (name === 'linkup' &&
      Boolean(s.dates.lower && s.dates.upper && s.dates.lower === s.dates.upper));
  const filter =
    localTime || s.title || s.url || s.site || s.perHost || s.include.length || s.exclude.length;
  const count = Math.min(10, s.limit * (filter ? 2 : 1));
  const params: Record<string, unknown> = { ...time };
  const defaults: Record<string, unknown> = {};
  const domains = s.site ? [s.site.host] : s.include;

  switch (name) {
    case 'anysearch':
      params.query = s.query;
      params.max_results = count;
      defaults.format = 'markdown';
      break;
    case 'brave':
      params.q = braveSiteQuery(s.query, domains);
      params.count = count;
      defaults.result_filter = 'web';
      break;
    case 'epochal': {
      params.query = s.query;
      params.num_results = count;
      defaults.include_text = false;
      if (s.snippet >= 1 && s.snippet <= 10000) defaults.max_snippet_characters = s.snippet;
      if (domains.length) {
        const effectiveDomains = domains.filter((d) => !matches(d, s.exclude));
        if (!effectiveDomains.length) throw new Error('域名或站点路径条件互斥');
        params.domains = effectiveDomains;
      }
      if (s.exclude.length) params.exclude_domains = s.exclude;
      break;
    }
    case 'exa':
      params.query = s.query;
      params.numResults = count;
      defaults.type = 'auto';
      defaults.contents = { highlights: true };
      if (domains.length === 1) params.includeDomains = domains;
      break;
    case 'keenable':
      params.query = s.query;
      params.max_results = count;
      defaults.mode = 'pro';
      if (domains.length === 1) params.site = domains[0];
      if (s.exclude.length) params.exclude_domains = s.exclude;
      if (s.snippet >= 180 && s.snippet <= 10000) defaults.snippet_max_length = s.snippet;
      break;
    case 'linkup':
      params.q = s.query;
      params.maxResults = count;
      defaults.depth = 'standard';
      defaults.outputType = 'searchResults';
      if (domains.length) params.includeDomains = domains;
      if (s.exclude.length) params.excludeDomains = s.exclude;
      break;
    case 'parallel': {
      params.search_queries = [s.query];
      defaults.mode = 'fast';
      const sourcePolicy: Record<string, unknown> = {};
      if (s.site) sourcePolicy.include_domains = [`${s.site.host}${s.site.path}`];
      else if (s.include.length) sourcePolicy.include_domains = s.include;
      if (s.exclude.length) sourcePolicy.exclude_domains = s.exclude;
      if (s.dates.lower) sourcePolicy.after_date = s.dates.lower;
      params.advanced_settings = {
        max_results: count,
        ...(Object.keys(sourcePolicy).length ? { source_policy: sourcePolicy } : {}),
      };
      break;
    }
    case 'perplexity':
      params.query = s.query;
      params.max_results = count;
      defaults.search_type = 'web';
      if (domains.length) params.search_domain_filter = domains;
      break;
    case 'tavily':
      params.query = s.query;
      params.max_results = count;
      defaults.search_depth = 'basic';
      if (domains.length) params.include_domains = domains;
      break;
    case 'tinyfish': {
      params.query = s.query;
      const includeCsv = domains.join(',');
      const excludeCsv = s.exclude.join(',');
      if (includeCsv.length + excludeCsv.length <= 1000) {
        if (includeCsv) params.include_domains = includeCsv;
        if (excludeCsv) params.exclude_domains = excludeCsv;
      }
      break;
    }
    case 'you':
      params.query = s.query;
      params.count = count;
      defaults.extraction = { extraction_mode: 'highlights' };
      if (/[\p{Script=Han}]/u.test(s.query)) defaults.language = 'ZH-HANS';
      // You.com include_domains 与 exclude_domains 互斥，同时存在时仅下推 include_domains，排除本地处理。
      if (domains.length) params.include_domains = domains;
      else if (s.exclude.length) params.exclude_domains = s.exclude;
      break;
  }

  for (const key of Object.keys(s.extra)) {
    if (Object.hasOwn(params, key))
      throw new Error(`--${key} 与交集字段生成的上游参数冲突，请只用交集字段`);
  }

  let planTime: unknown = time;
  if (time !== null) {
    if (name === 'parallel') {
      if (s.dates.lower && s.dates.end) {
        planTime = { after_date: s.dates.lower, before: 'local' };
      } else if (s.dates.lower) {
        planTime = { after_date: s.dates.lower };
      } else if (s.dates.end) {
        planTime = 'local';
      } else {
        planTime = {};
      }
    } else if (name === 'linkup' && localTime) {
      planTime = { toDate: s.dates.upper, single_day: 'local' };
    } else if (localTime) {
      planTime = 'local';
    }
  }

  return {
    name,
    params: { ...defaults, ...params, ...s.extra },
    count,
    time: planTime,
    coefficient: s.coefficients.get(name) ?? 1,
  };
}
export type Plan = ReturnType<typeof plan>;
