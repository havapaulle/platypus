import { CLI_COMMAND } from '../command.js';
import { getQuery, parseOptions, requireKey } from './arguments.js';
import { fetchStrictJson, safeRequestId } from './safe-http.js';
import type { BuildRequest, SearchProvider } from './types.js';

const STRING_OPTIONS = ['depth', 'outputType', 'fromDate', 'toDate'];
const DEPTHS = ['flash', 'fast', 'standard', 'deep'];
const OUTPUT_TYPES = ['searchResults', 'sourcedAnswer', 'structured'];

function normalizePayload(options: Record<string, unknown>): Record<string, unknown> {
  const { query, ...payload } = options;
  if (query !== undefined && payload.q === undefined) {
    payload.q = query;
  }
  if (payload.depth === undefined) {
    payload.depth = 'standard';
  }
  if (payload.outputType === undefined) {
    payload.outputType = 'searchResults';
  }
  return payload;
}

function validateOptions(payload: Record<string, unknown>): void {
  if (typeof payload.q !== 'string' || !payload.q.trim()) {
    throw new Error('--query 必须为非空字符串');
  }
  if (typeof payload.depth !== 'string' || !DEPTHS.includes(payload.depth)) {
    throw new Error(`--depth 必须为: ${DEPTHS.join(', ')}`);
  }
  if (typeof payload.outputType !== 'string' || !OUTPUT_TYPES.includes(payload.outputType)) {
    throw new Error(`--outputType 必须为: ${OUTPUT_TYPES.join(', ')}`);
  }
  const maxResults = payload.maxResults;
  if (
    maxResults !== undefined &&
    (typeof maxResults !== 'number' ||
      !Number.isInteger(maxResults) ||
      maxResults < 1 ||
      maxResults > 20)
  ) {
    throw new Error('--maxResults 必须为 1-20 的整数');
  }
  if (
    typeof payload.fromDate === 'string' &&
    typeof payload.toDate === 'string' &&
    payload.fromDate >= payload.toDate
  ) {
    throw new Error('Linkup 的 --fromDate 必须严格早于 --toDate');
  }
}

export const linkupRequest: BuildRequest = (options, getConfig, signal) => {
  const apiKey = requireKey(getConfig, 'PLATYPUS_LINKUP_API_KEY');
  let headers: Headers;
  try {
    headers = new Headers({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    });
  } catch {
    throw new Error('PLATYPUS_LINKUP_API_KEY 不是有效的 Bearer 鉴权值');
  }
  const payload = normalizePayload(options);
  return [
    'https://api.linkup.so/v1/search',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal,
    },
  ];
};

export const linkup: SearchProvider = {
  help: `${CLI_COMMAND} search linkup --query <文本> [--depth standard|fast|flash|deep] [--outputType searchResults|sourcedAnswer|structured] [--maxResults 5] [--includeDomains '["example.com"]'] [--excludeDomains '["spam.com"]'] [--fromDate 2026-01-01] [--toDate 2026-01-31]\n调用 Linkup Search API (POST https://api.linkup.so/v1/search). 备选渠道, 默认 depth=standard、outputType=searchResults. 错误不输出上游错误正文.`,
  async run(args, getConfig, signal) {
    const options = parseOptions(args, 'query', STRING_OPTIONS);
    const query = getQuery(options);
    const payload = normalizePayload(options);
    validateOptions(payload);
    const request = linkupRequest(payload, getConfig, signal);
    const { rawResponse, value, requestId } = await fetchStrictJson('Linkup', request, signal);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(
        requestId
          ? `Linkup 响应缺少有效搜索结果; request_id=${requestId}`
          : 'Linkup 响应缺少有效搜索结果',
      );
    }
    const root = value as Record<string, unknown>;
    if (root.error) {
      const reqId = safeRequestId(root.request_id) ?? requestId;
      throw new Error(
        reqId
          ? `Linkup 上游业务错误 (HTTP 200); request_id=${reqId}`
          : 'Linkup 上游业务错误 (HTTP 200)',
      );
    }
    if (payload.outputType === 'searchResults' && !Array.isArray(root.results)) {
      throw new Error(
        requestId
          ? `Linkup 响应缺少有效搜索结果; request_id=${requestId}`
          : 'Linkup 响应缺少有效搜索结果',
      );
    }
    return { query, rawResponse };
  },
};
