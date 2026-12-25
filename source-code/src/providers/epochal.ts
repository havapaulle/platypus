import { CLI_COMMAND } from '../command.js';
import { getQuery, parseOptions, requireKey } from './arguments.js';
import { fetchStrictJson, safeRequestId } from './safe-http.js';
import type { BuildRequest, SearchProvider } from './types.js';

const STRING_OPTIONS = ['location', 'published_after', 'published_before'];
const SUPPORTED_OPTIONS = [
  'query',
  'num_results',
  'domains',
  'exclude_domains',
  'languages',
  'location',
  'published_after',
  'published_before',
  'categories',
  'include_text',
  'max_snippet_characters',
];
const CATEGORIES = ['news', 'finance', 'legal', 'publications', 'companies', 'people', 'maps'];

function validateOptions(options: Record<string, unknown>): void {
  if (Object.keys(options).some((option) => !SUPPORTED_OPTIONS.includes(option))) {
    throw new Error(
      `Epochal 只接受: ${SUPPORTED_OPTIONS.map((option) => `--${option}`).join(', ')}`,
    );
  }
  const query = options.query;
  if (typeof query !== 'string' || !query.trim() || Array.from(query).length > 1000) {
    throw new Error('--query 必须为 1-1000 字符的非空字符串');
  }
  const numResults = options.num_results;
  if (
    numResults !== undefined &&
    (typeof numResults !== 'number' ||
      !Number.isInteger(numResults) ||
      numResults < 1 ||
      numResults > 20)
  ) {
    throw new Error('--num_results 必须为 1-20 的整数');
  }
  const maxChars = options.max_snippet_characters;
  if (
    maxChars !== undefined &&
    maxChars !== null &&
    (typeof maxChars !== 'number' ||
      !Number.isInteger(maxChars) ||
      maxChars < 1 ||
      maxChars > 10000)
  ) {
    throw new Error('--max_snippet_characters 必须为 1-10000 的整数');
  }
  if (options.include_text !== undefined && typeof options.include_text !== 'boolean') {
    throw new Error('--include_text 必须为 true 或 false');
  }
  for (const field of ['domains', 'exclude_domains', 'languages'] as const) {
    const value = options[field];
    if (value !== undefined) {
      if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !item.trim())) {
        throw new Error(`--${field} 必须为非空字符串 JSON 数组`);
      }
    }
  }
  const totalDomains =
    (Array.isArray(options.domains) ? options.domains.length : 0) +
    (Array.isArray(options.exclude_domains) ? options.exclude_domains.length : 0);
  if (totalDomains > 200) {
    throw new Error('--domains 与 --exclude_domains 合计不能超过 200 项');
  }
  if (Array.isArray(options.languages) && options.languages.length > 8) {
    throw new Error('--languages 不能超过 8 项');
  }
  if (options.categories !== undefined) {
    if (
      !Array.isArray(options.categories) ||
      options.categories.some((item) => typeof item !== 'string' || !CATEGORIES.includes(item))
    ) {
      throw new Error(`--categories 的每一项必须为: ${CATEGORIES.join(', ')}`);
    }
  }
}

export const epochalRequest: BuildRequest = (options, getConfig, signal) => {
  const apiKey = requireKey(getConfig, 'PLATYPUS_EPOCHAL_API_KEY');
  let headers: Headers;
  try {
    headers = new Headers({
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
    });
  } catch {
    throw new Error('PLATYPUS_EPOCHAL_API_KEY 不是有效的鉴权值');
  }
  return [
    'https://api.epochal.com/v1/search',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(options),
      signal,
    },
  ];
};

export const epochal: SearchProvider = {
  help: `${CLI_COMMAND} search epochal --query <文本> [--num_results 10] [--domains '["example.com"]'] [--exclude_domains '["reddit.com"]'] [--languages '["zh"]'] [--location CN] [--published_after 2026-01-01T00:00:00Z] [--published_before 2026-12-31T23:59:59Z] [--categories '["news"]'] [--max_snippet_characters 1500] [--include_text false]\n调用 Epochal Live Search API (POST /v1/search), 严格校验参数名, 返回原始 JSON. 错误不输出上游错误正文.`,
  async run(args, getConfig, signal) {
    const options = parseOptions(args, 'query', STRING_OPTIONS);
    validateOptions(options);
    const query = getQuery(options);
    const request = epochalRequest(options, getConfig, signal);
    const { rawResponse, value, requestId } = await fetchStrictJson('Epochal', request, signal);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(
        requestId
          ? `Epochal 响应缺少有效搜索结果; request_id=${requestId}`
          : 'Epochal 响应缺少有效搜索结果',
      );
    }
    const root = value as Record<string, unknown>;
    if (root.error) {
      const reqId = safeRequestId(root.request_id) ?? requestId;
      throw new Error(
        reqId
          ? `Epochal 上游业务错误 (HTTP 200); request_id=${reqId}`
          : 'Epochal 上游业务错误 (HTTP 200)',
      );
    }
    if (!Array.isArray(root.results)) {
      throw new Error(
        requestId
          ? `Epochal 响应缺少有效搜索结果; request_id=${requestId}`
          : 'Epochal 响应缺少有效搜索结果',
      );
    }
    return { query, rawResponse };
  },
};
