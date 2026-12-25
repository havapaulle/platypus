import { CLI_COMMAND } from '../command.js';
import { getQuery, parseOptions, requireKey } from './arguments.js';
import { fetchStrictJson, safeRequestId } from './safe-http.js';
import type { BuildRequest, SearchProvider } from './types.js';

const STRING_OPTIONS = [
  'language',
  'location',
  'after_date',
  'before_date',
  'domain_type',
  'purpose',
];

function serializeParam(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => String(item)).join(',');
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function validateOptions(options: Record<string, unknown>): void {
  const query = options.query;
  if (typeof query !== 'string' || !query.trim() || Array.from(query).length > 2000) {
    throw new Error('--query 必须为 1-2000 字符的非空字符串');
  }
  const page = options.page;
  if (
    page !== undefined &&
    (typeof page !== 'number' || !Number.isInteger(page) || page < 0 || page > 10)
  ) {
    throw new Error('--page 必须为 0-10 的整数');
  }
  if (
    options.recency_minutes !== undefined &&
    (options.after_date !== undefined || options.before_date !== undefined)
  ) {
    throw new Error('--recency_minutes 不能与 --after_date / --before_date 同用');
  }
  if (
    options.domain_type === 'research_paper' &&
    (options.after_date !== undefined || options.before_date !== undefined)
  ) {
    throw new Error('--domain_type research_paper 不支持 --after_date / --before_date');
  }
}

export const tinyfishRequest: BuildRequest = (options, getConfig, signal) => {
  const apiKey = requireKey(getConfig, 'PLATYPUS_TINYFISH_API_KEY');
  let headers: Headers;
  try {
    headers = new Headers({
      Accept: 'application/json',
      'X-API-Key': apiKey,
    });
  } catch {
    throw new Error('PLATYPUS_TINYFISH_API_KEY 不是有效的鉴权值');
  }
  const url = new URL('https://api.search.tinyfish.ai/');
  for (const [name, value] of Object.entries(options)) {
    if (value !== undefined && value !== null) {
      url.searchParams.set(name, serializeParam(value));
    }
  }
  return [
    url.toString(),
    {
      method: 'GET',
      headers,
      signal,
    },
  ];
};

export const tinyfish: SearchProvider = {
  help: `${CLI_COMMAND} search tinyfish --query <文本> [--language zh] [--location CN] [--page 0] [--include_domains example.com,docs.org] [--exclude_domains spam.com] [--after_date 2026-01-01] [--before_date 2026-01-31] [--domain_type news|research_paper]\n调用 TinyFish TinySearch API (GET https://api.search.tinyfish.ai/). 备选渠道, 无条数参数(每页约 10 条). 错误不输出上游错误正文.`,
  async run(args, getConfig, signal) {
    const options = parseOptions(args, 'query', STRING_OPTIONS);
    validateOptions(options);
    const query = getQuery(options);
    const request = tinyfishRequest(options, getConfig, signal);
    const { rawResponse, value, requestId } = await fetchStrictJson('TinyFish', request, signal);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(
        requestId
          ? `TinyFish 响应缺少有效搜索结果; request_id=${requestId}`
          : 'TinyFish 响应缺少有效搜索结果',
      );
    }
    const root = value as Record<string, unknown>;
    if (root.error) {
      const reqId = safeRequestId(root.request_id) ?? requestId;
      throw new Error(
        reqId
          ? `TinyFish 上游业务错误 (HTTP 200); request_id=${reqId}`
          : 'TinyFish 上游业务错误 (HTTP 200)',
      );
    }
    if (!Array.isArray(root.results)) {
      throw new Error(
        requestId
          ? `TinyFish 响应缺少有效搜索结果; request_id=${requestId}`
          : 'TinyFish 响应缺少有效搜索结果',
      );
    }
    return { query, rawResponse };
  },
};
