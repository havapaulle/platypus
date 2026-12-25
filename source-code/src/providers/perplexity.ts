import { CLI_COMMAND } from '../command.js';
import { getQuery, parseOptions, requireKey } from './arguments.js';
import { requestJson } from './request.js';
import type { BuildRequest, SearchProvider } from './types.js';

const SUPPORTED_OPTIONS = [
  'query',
  'max_results',
  'search_type',
  'country',
  'search_language_filter',
  'search_domain_filter',
  'last_updated_after_filter',
  'last_updated_before_filter',
  'search_after_date_filter',
  'search_before_date_filter',
  'search_recency_filter',
];
const SEARCH_TYPES = ['web', 'fast', 'people'];
const RECENCY_FILTERS = ['hour', 'day', 'week', 'month', 'year'];
const DATE_FILTERS = [
  'last_updated_after_filter',
  'last_updated_before_filter',
  'search_after_date_filter',
  'search_before_date_filter',
];

function validateOptions(options: Record<string, unknown>): void {
  if (Object.keys(options).some((option) => !SUPPORTED_OPTIONS.includes(option))) {
    throw new Error(
      `Perplexity 只接受: ${SUPPORTED_OPTIONS.map((option) => `--${option}`).join(', ')}`,
    );
  }
  const maxResults = options.max_results;
  if (
    maxResults !== undefined &&
    (typeof maxResults !== 'number' ||
      !Number.isInteger(maxResults) ||
      maxResults < 1 ||
      maxResults > 50)
  ) {
    throw new Error('--max_results 必须为 1-50 的整数');
  }
  const searchType = options.search_type;
  if (searchType !== undefined && !SEARCH_TYPES.includes(searchType as string)) {
    throw new Error(`--search_type 必须为: ${SEARCH_TYPES.join(', ')}`);
  }
  // 文档约定 max_results 大于 20 仅支持 people 搜索, 在客户端提前拦截, 避免无谓的上游 422。
  if (typeof maxResults === 'number' && maxResults > 20 && searchType !== 'people') {
    throw new Error('--max_results 大于 20 时必须同时指定 --search_type people');
  }
  const country = options.country;
  if (country !== undefined && (typeof country !== 'string' || !/^[A-Za-z]{2}$/u.test(country))) {
    throw new Error('--country 必须为 2 位 ISO 3166-1 国家代码');
  }
  const languageFilter = options.search_language_filter;
  if (languageFilter !== undefined) {
    if (!Array.isArray(languageFilter) || languageFilter.length > 20) {
      throw new Error('--search_language_filter 必须为最多 20 项的 JSON 数组');
    }
    if (languageFilter.some((code) => typeof code !== 'string' || !/^[A-Za-z]{2}$/u.test(code))) {
      throw new Error('--search_language_filter 的每一项必须为 2 位 ISO 639-1 语言代码');
    }
  }
  const domainFilter = options.search_domain_filter;
  if (domainFilter !== undefined) {
    if (!Array.isArray(domainFilter) || domainFilter.length > 20) {
      throw new Error('--search_domain_filter 必须为最多 20 项的 JSON 数组');
    }
    if (
      domainFilter.some((domain) => typeof domain !== 'string' || !domain || domain.length > 253)
    ) {
      throw new Error('--search_domain_filter 的每一项必须为不超过 253 字符的域名');
    }
  }
  for (const option of DATE_FILTERS) {
    const value = options[option];
    if (
      value !== undefined &&
      (typeof value !== 'string' || !/^\d{2}\/\d{2}\/\d{4}$/u.test(value))
    ) {
      throw new Error(`--${option} 必须为 MM/DD/YYYY 格式的日期字符串`);
    }
  }
  const recency = options.search_recency_filter;
  if (recency !== undefined && !RECENCY_FILTERS.includes(recency as string)) {
    throw new Error(`--search_recency_filter 必须为: ${RECENCY_FILTERS.join(', ')}`);
  }
}

export const perplexityRequest: BuildRequest = (options, getConfig, signal) => {
  return [
    'https://api.perplexity.ai/search',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${requireKey(getConfig, 'PLATYPUS_PERPLEXITY_API_KEY')}`,
      },
      body: JSON.stringify(options),
      signal,
    },
  ];
};

export const perplexity: SearchProvider = {
  help: `${CLI_COMMAND} search perplexity --query <文本> [--max_results 10] [--search_type web|fast|people] [--country US] [--search_language_filter '["en"]'] [--search_domain_filter '["example.com"]'] [--search_recency_filter day] [--search_after_date_filter 01/23/2025] [--search_before_date_filter 06/30/2025] [--last_updated_after_filter 01/23/2025] [--last_updated_before_filter 06/30/2025]\n调用 Perplexity Search API, 返回 results[] 原始 JSON. max_results 上限: web/fast 为 20, people 为 50; 日期过滤为 MM/DD/YYYY.`,
  async run(args, getConfig, signal) {
    const options = parseOptions(args);
    validateOptions(options);
    const query = getQuery(options);
    const rawResponse = await requestJson(...perplexityRequest(options, getConfig, signal));
    return { query, rawResponse };
  },
};
