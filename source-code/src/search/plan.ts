import type { Provider, Search } from './options.js';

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
    case 'exa':
      if (lower) params.startPublishedDate = `${lower}T00:00:00.000Z`;
      if (upper) params.endPublishedDate = `${upper}T23:59:59.999Z`;
      break;
    case 'keenable':
      if (lower) params.published_after = lower;
      if (upper) params.published_before = upper;
      break;
    case 'perplexity':
      if (lower) params.search_after_date_filter = mdy(lower);
      if (end) params.search_before_date_filter = mdy(end);
      break;
    case 'tavily':
      if (start) params.start_date = start;
      if (end) params.end_date = end;
      params.filter_by_published_date = true;
      break;
  }
  return params;
}

export function plan(name: Provider, s: Search) {
  const time = dates(name, s.dates);
  if (!time && s.mode === 'single')
    throw new Error('Brave 单边日期超过哨兵范围（1970-01-01 / 今天 UTC）');
  const localTime = name === 'anysearch' && Boolean(s.dates.start || s.dates.end);
  const filter =
    localTime || s.title || s.url || s.site || s.perHost || s.include.length || s.exclude.length;
  const count = Math.min(10, s.limit * (filter ? 2 : 1));
  const params: Record<string, unknown> = { ...time };
  const defaults: Record<string, unknown> = {};
  const domains = s.site ? [s.site.host] : s.include;
  params[name === 'brave' ? 'q' : 'query'] = s.query;
  params[name === 'brave' ? 'count' : name === 'exa' ? 'numResults' : 'max_results'] = count;
  switch (name) {
    case 'brave':
      defaults.result_filter = 'web';
      break;
    case 'exa':
      defaults.contents = { highlights: true };
      if (domains.length === 1) params.includeDomains = domains;
      break;
    case 'keenable':
      if (domains.length === 1) params.site = domains[0];
      if (s.exclude.length) params.exclude_domains = s.exclude;
      if (s.snippet >= 180 && s.snippet <= 10000) defaults.snippet_max_length = s.snippet;
      break;
    case 'perplexity':
      if (domains.length) params.search_domain_filter = domains;
      break;
    case 'tavily':
      if (domains.length) params.include_domains = domains;
      break;
  }
  for (const key of Object.keys(s.extra)) {
    if (Object.hasOwn(params, key))
      throw new Error(`--${key} 与交集字段生成的上游参数冲突，请只用交集字段`);
  }
  return {
    name,
    params: { ...defaults, ...params, ...s.extra },
    count,
    time: localTime ? 'local' : time,
    coefficient: s.coefficients.get(name) ?? 1,
  };
}
export type Plan = ReturnType<typeof plan>;
