import { CLI_COMMAND } from '../command.js';
import { getQuery, parseOptions, requireKey } from './arguments.js';
import type { BuildRequest, SearchProvider } from './types.js';

const SUPPORTED_OPTIONS = ['query', 'max_results', 'tag', 'zone', 'language', 'params', 'format'];

function validateOptions(options: Record<string, unknown>): void {
  if (Object.keys(options).some((option) => !SUPPORTED_OPTIONS.includes(option))) {
    throw new Error(
      `AnySearch 只接受: ${SUPPORTED_OPTIONS.map((option) => `--${option}`).join(', ')}`,
    );
  }
  const maxResults = options.max_results;
  if (
    maxResults !== undefined &&
    (typeof maxResults !== 'number' ||
      !Number.isInteger(maxResults) ||
      maxResults < 1 ||
      maxResults > 10)
  ) {
    throw new Error('--max_results 必须为 1-10 的整数');
  }
  const tag = options.tag;
  if (tag !== undefined && (typeof tag !== 'string' || !/^[^.\s]+\.[^.\s]+$/u.test(tag))) {
    throw new Error('--tag 必须为已发现的完整 domain.sub_domain 标签');
  }
  if (options.zone !== undefined && options.zone !== 'cn' && options.zone !== 'intl') {
    throw new Error('--zone 必须为 cn 或 intl');
  }
  const language = options.language;
  if (language !== undefined && (typeof language !== 'string' || !language.trim())) {
    throw new Error('--language 必须为非空字符串');
  }
  const params = options.params;
  if (
    params !== undefined &&
    (params === null || typeof params !== 'object' || Array.isArray(params))
  ) {
    throw new Error('--params 必须为 JSON 对象');
  }
  if (options.format !== undefined && options.format !== 'json' && options.format !== 'markdown') {
    throw new Error('--format 必须为 json 或 markdown');
  }
}

function responseError(status: number, requestId: string): Error {
  return new Error(`AnySearch HTTP ${status}; request_id=${requestId}`);
}

export const anysearchRequest: BuildRequest = (options, getConfig, signal) => {
  const apiKey = requireKey(getConfig, 'PLATYPUS_ANYSEARCH_API_KEY');
  let headers: Headers;
  try {
    headers = new Headers({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    });
  } catch {
    throw new Error('PLATYPUS_ANYSEARCH_API_KEY 不是有效的 Bearer 鉴权值');
  }
  return [
    'https://api.anysearch.com/v1/search',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(options),
      signal,
    },
  ];
};

export const anysearch: SearchProvider = {
  help: `${CLI_COMMAND} search anysearch --query <文本> [--max_results 5] [--tag domain.sub_domain] [--params '{"type":"stock"}'] [--zone cn|intl] [--language zh-CN] [--format json|markdown]\n通用搜索省略 tag 和 params; 垂直搜索先发现合法 tag 和能力参数. 仅校验公开字段, 不自动发现能力或推断 params. 错误只输出 HTTP 状态和 request_id, 不输出错误正文.`,
  async run(args, getConfig, signal) {
    const options = parseOptions(args);
    validateOptions(options);
    const query = getQuery(options);
    const request = anysearchRequest(options, getConfig, signal);
    let response: Response;
    try {
      response = await fetch(...request);
    } catch {
      signal.throwIfAborted();
      throw new Error('AnySearch 请求连接失败');
    }
    let requestId = response.headers.get('X-Request-ID') || 'unknown';
    // HTTP 402 的正文可能包含完整凭据, 错误响应不能经过会打印正文的公共请求函数.
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw responseError(response.status, requestId);
    }
    let rawResponse: string;
    let value: unknown;
    try {
      rawResponse = await response.text();
      value = JSON.parse(rawResponse);
    } catch {
      // JSON.parse 的错误消息可能截取正文, 读取失败或解析失败也只返回安全的诊断字段.
      signal.throwIfAborted();
      throw responseError(response.status, requestId);
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw responseError(response.status, requestId);
    }
    const result = value as Record<string, unknown>;
    if (requestId === 'unknown' && typeof result.request_id === 'string' && result.request_id) {
      requestId = result.request_id;
    }
    // 即使网关使用 HTTP 200 返回业务错误, 也不把 message 或原始正文交给 stdout 和 AI.
    if (result.code !== 0) throw responseError(response.status, requestId);
    return { query, rawResponse };
  },
};
