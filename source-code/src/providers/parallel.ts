import { CLI_COMMAND } from '../command.js';
import { getQuery, parseOptions, requireKey } from './arguments.js';
import { fetchStrictJson, safeRequestId } from './safe-http.js';
import type { BuildRequest, SearchProvider } from './types.js';

const MODES = ['fast', 'turbo', 'basic', 'advanced'];

function normalizePayload(options: Record<string, unknown>): Record<string, unknown> {
  const { query, ...payload } = options;
  if (query !== undefined && payload.search_queries === undefined) {
    payload.search_queries = [query];
  }
  if (payload.mode === undefined) {
    // 默认锁 fast 档（$1/千次），避免未传 mode 时上游默认走 advanced（$5/千次）产生高额扣费。
    payload.mode = 'fast';
  }
  return payload;
}

function validateOptions(payload: Record<string, unknown>): void {
  const queries = payload.search_queries;
  if (
    !Array.isArray(queries) ||
    !queries.length ||
    queries.some((item) => typeof item !== 'string' || !item.trim())
  ) {
    throw new Error('--query / --search_queries 必须包含至少一条非空查询');
  }
  if (
    payload.mode !== undefined &&
    (typeof payload.mode !== 'string' || !MODES.includes(payload.mode))
  ) {
    throw new Error(`--mode 必须为: ${MODES.join(', ')}`);
  }
  if (
    payload.max_chars_total !== undefined &&
    (typeof payload.max_chars_total !== 'number' ||
      !Number.isInteger(payload.max_chars_total) ||
      payload.max_chars_total < 1)
  ) {
    throw new Error('--max_chars_total 必须为正整数');
  }
}

export const parallelRequest: BuildRequest = (options, getConfig, signal) => {
  const apiKey = requireKey(getConfig, 'PLATYPUS_PARALLEL_API_KEY');
  let headers: Headers;
  try {
    headers = new Headers({
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
    });
  } catch {
    throw new Error('PLATYPUS_PARALLEL_API_KEY 不是有效的鉴权值');
  }
  const payload = normalizePayload(options);
  return [
    'https://api.parallel.ai/v1/search',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal,
    },
  ];
};

export const parallel: SearchProvider = {
  help: `${CLI_COMMAND} search parallel --query <文本> [--mode fast|turbo|basic|advanced] [--max_chars_total 3000] [--objective <目标>] [--advanced_settings '{"max_results":5,"source_policy":{"after_date":"2026-01-01"}}']\n调用 Parallel Search v1 API (POST /v1/search). 省略 --mode 时默认锁定 fast 档以控费; 绑卡超额按量扣费, 请注意用量. 错误不输出上游错误正文.`,
  async run(args, getConfig, signal) {
    const options = parseOptions(args, 'query', ['mode', 'objective']);
    const query = getQuery(options);
    const payload = normalizePayload(options);
    validateOptions(payload);
    const request = parallelRequest(payload, getConfig, signal);
    const { rawResponse, value, requestId } = await fetchStrictJson('Parallel', request, signal);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(
        requestId
          ? `Parallel 响应缺少有效搜索结果; request_id=${requestId}`
          : 'Parallel 响应缺少有效搜索结果',
      );
    }
    const root = value as Record<string, unknown>;
    if (root.type === 'error' || root.error) {
      const reqId = safeRequestId(root.request_id) ?? requestId;
      throw new Error(
        reqId
          ? `Parallel 上游业务错误 (HTTP 200); request_id=${reqId}`
          : 'Parallel 上游业务错误 (HTTP 200)',
      );
    }
    if (!Array.isArray(root.results)) {
      throw new Error(
        requestId
          ? `Parallel 响应缺少有效搜索结果; request_id=${requestId}`
          : 'Parallel 响应缺少有效搜索结果',
      );
    }
    return { query, rawResponse };
  },
};
