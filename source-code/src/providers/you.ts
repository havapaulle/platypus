import { CLI_COMMAND } from '../command.js';
import { getQuery, parseOptions, requireKey } from './arguments.js';
import { fetchStrictJson, safeRequestId } from './safe-http.js';
import type { BuildRequest, SearchProvider } from './types.js';

const STRING_OPTIONS = ['language', 'country', 'freshness', 'safesearch'];

function validateOptions(options: Record<string, unknown>): void {
  const count = options.count;
  if (
    count !== undefined &&
    (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 100)
  ) {
    throw new Error('--count 必须为 1-100 的整数');
  }
  if (options.include_domains !== undefined && options.exclude_domains !== undefined) {
    throw new Error('You.com 的 --include_domains 与 --exclude_domains 互斥，不能同时传入');
  }
}

export const youRequest: BuildRequest = (options, getConfig, signal) => {
  const apiKey = requireKey(getConfig, 'PLATYPUS_YOU_API_KEY');
  let headers: Headers;
  try {
    headers = new Headers({
      'Content-Type': 'application/json',
      'X-API-Key': apiKey,
    });
  } catch {
    throw new Error('PLATYPUS_YOU_API_KEY 不是有效的鉴权值');
  }
  return [
    'https://ydc-index.io/v1/search',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(options),
      signal,
    },
  ];
};

export const you: SearchProvider = {
  help: `${CLI_COMMAND} search you --query <文本> [--count 5] [--language ZH-HANS] [--country CN] [--freshness 2026-01-01to2026-01-31] [--include_domains '["example.com"]'] [--exclude_domains '["spam.com"]'] [--extraction '{"extraction_mode":"highlights"}']\n调用 You.com Web Search API (POST https://ydc-index.io/v1/search). include_domains 与 exclude_domains 互斥; 简体中文建议传 --language ZH-HANS. 错误不输出上游错误正文.`,
  async run(args, getConfig, signal) {
    const options = parseOptions(args, 'query', STRING_OPTIONS);
    validateOptions(options);
    const query = getQuery(options);
    const request = youRequest(options, getConfig, signal);
    const { rawResponse, value, requestId } = await fetchStrictJson('You.com', request, signal);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(
        requestId
          ? `You.com 响应缺少有效搜索结果; request_id=${requestId}`
          : 'You.com 响应缺少有效搜索结果',
      );
    }
    const root = value as Record<string, unknown>;
    if (root.error) {
      const reqId = safeRequestId(root.request_id) ?? requestId;
      throw new Error(
        reqId
          ? `You.com 上游业务错误 (HTTP 200); request_id=${reqId}`
          : 'You.com 上游业务错误 (HTTP 200)',
      );
    }
    const results =
      root.results && typeof root.results === 'object' && !Array.isArray(root.results)
        ? (root.results as Record<string, unknown>)
        : null;
    if (!results || !Array.isArray(results.web)) {
      throw new Error(
        requestId
          ? `You.com 响应缺少有效搜索结果; request_id=${requestId}`
          : 'You.com 响应缺少有效搜索结果',
      );
    }
    return { query, rawResponse };
  },
};
