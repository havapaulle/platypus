import { setTimeout as sleep } from 'node:timers/promises';
import { CLI_COMMAND } from '../command.js';
import { getQuery, parseOptions, requireKey } from './arguments.js';
import type { BuildRequest, SearchProvider } from './types.js';

const STRING_OPTIONS = [
  'mode',
  'site',
  'published_after',
  'published_before',
  'acquired_after',
  'acquired_before',
  'query_time',
  'safety_mode',
  'session_id',
  'objective',
];
const SUPPORTED_OPTIONS = [
  'query',
  ...STRING_OPTIONS,
  'exclude_domains',
  'max_results',
  'snippet_max_length',
  'disable_cards',
];
const MAX_ATTEMPTS = 3;
const MAX_TIMER_MILLISECONDS = 2_147_483_647;

function validateOptions(options: Record<string, unknown>): void {
  if (Object.keys(options).some((option) => !SUPPORTED_OPTIONS.includes(option))) {
    throw new Error('Keenable 存在未知参数, 请查看 search keenable --help');
  }
  for (const name of STRING_OPTIONS) {
    const value = options[name];
    if (value !== undefined && (typeof value !== 'string' || !value.trim())) {
      throw new Error(`--${name} 必须为非空字符串`);
    }
  }
  for (const [name, minimum, maximum] of [
    ['max_results', 1, 50],
    ['snippet_max_length', 180, 10000],
  ] as const) {
    const value = options[name];
    if (
      value !== undefined &&
      (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > maximum)
    ) {
      throw new Error(`--${name} 必须为 ${minimum}-${maximum} 的整数`);
    }
  }
  if (options.mode !== undefined && options.mode !== 'pro' && options.mode !== 'realtime') {
    throw new Error('--mode 必须为 pro 或 realtime');
  }
  if (
    options.safety_mode !== undefined &&
    !['off', 'moderate', 'strict'].includes(options.safety_mode as string)
  ) {
    throw new Error('--safety_mode 必须为 off, moderate 或 strict');
  }
  if (options.disable_cards !== undefined && typeof options.disable_cards !== 'boolean') {
    throw new Error('--disable_cards 必须为 true 或 false');
  }
  const excludeDomains = options.exclude_domains;
  if (excludeDomains !== undefined && excludeDomains !== null) {
    if (
      !Array.isArray(excludeDomains) ||
      excludeDomains.length > 2000 ||
      excludeDomains.some(
        (domain) =>
          typeof domain !== 'string' || !domain.trim() || Buffer.byteLength(domain, 'utf8') > 2048,
      )
    ) {
      throw new Error(
        '--exclude_domains 必须为最多 2000 项的字符串数组, 每项非空且不超过 2048 字节',
      );
    }
  }
  if (typeof options.session_id === 'string' && Array.from(options.session_id).length > 128) {
    throw new Error('--session_id 不能超过 128 个字符');
  }
  if (typeof options.objective === 'string' && Array.from(options.objective).length > 5000) {
    throw new Error('--objective 不能超过 5000 个字符');
  }
  if (
    options.safety_mode !== undefined &&
    options.safety_mode !== 'off' &&
    options.disable_cards === true
  ) {
    throw new Error('--safety_mode moderate/strict 不能与 --disable_cards true 同用');
  }
}

function retryDelay(response: Response, attempt: number): number {
  const fallback = 1000 * 2 ** attempt;
  const value = response.headers.get('Retry-After');
  if (!value?.trim()) return fallback;
  const seconds = /^\d+(?:\.\d+)?$/u.test(value.trim()) ? Number(value) : Number.NaN;
  const milliseconds = Number.isNaN(seconds) ? Date.parse(value) - Date.now() : seconds * 1000;
  return Number.isFinite(milliseconds) ? Math.max(0, milliseconds) : fallback;
}

async function waitForRetry(milliseconds: number, signal: AbortSignal): Promise<void> {
  // 重试等待也计入 provider 总超时, 超大 Retry-After 分段计时以免 Node 截断成 1ms.
  let remaining = milliseconds;
  while (remaining > MAX_TIMER_MILLISECONDS) {
    await sleep(MAX_TIMER_MILLISECONDS, undefined, { signal });
    remaining -= MAX_TIMER_MILLISECONDS;
  }
  await sleep(remaining, undefined, { signal });
}

export const keenableRequest: BuildRequest = (options, getConfig, signal) => {
  const apiKey = requireKey(getConfig, 'PLATYPUS_KEENABLE_API_KEY');
  let headers: Headers;
  try {
    headers = new Headers({
      'Content-Type': 'application/json',
      'X-API-Key': apiKey,
      'X-Keenable-Title': 'Platypus',
    });
  } catch {
    throw new Error('PLATYPUS_KEENABLE_API_KEY 不是有效的鉴权值');
  }
  return [
    'https://api.keenable.ai/v1/search',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(options),
      signal,
    },
  ];
};

export const keenable: SearchProvider = {
  help: `${CLI_COMMAND} search keenable --query <文本> [--mode pro|realtime] [--max_results 5] [--snippet_max_length 500] [--site arxiv.org] [--exclude_domains '["example.com"]']\n其他字段: --published_after, --published_before, --acquired_after, --acquired_before, --query_time, --disable_cards true|false, --safety_mode off|moderate|strict, --session_id, --objective.\n使用 PLATYPUS_KEENABLE_API_KEY, 仅调用鉴权搜索端点; 返回原始 JSON, 正文见 results[].snippet. 402 不重试, 429/5xx 最多尝试 3 次并遵守 Retry-After, 共用 provider 超时.`,
  async run(args, getConfig, signal) {
    // query_time 可接受纯数字 Unix 秒字符串, 这些字段不能经过通用 JSON/数字转换.
    const options = parseOptions(args, 'query', STRING_OPTIONS);
    validateOptions(options);
    const query = getQuery(options);
    const request = keenableRequest(options, getConfig, signal);
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      signal.throwIfAborted();
      let response: Response;
      try {
        response = await fetch(...request);
      } catch {
        signal.throwIfAborted();
        throw new Error('Keenable 请求连接失败');
      }
      if (response.ok) {
        let rawResponse: string;
        let value: unknown;
        try {
          rawResponse = await response.text();
          value = JSON.parse(rawResponse);
        } catch {
          signal.throwIfAborted();
          throw new Error('Keenable 响应读取或 JSON 解析失败');
        }
        if (
          !value ||
          typeof value !== 'object' ||
          !Array.isArray((value as Record<string, unknown>).results) ||
          'error' in value
        ) {
          throw new Error('Keenable 响应缺少有效搜索结果');
        }
        return { query, rawResponse };
      }
      // 错误正文不交给日志或 AI, 余额不足时不能改用匿名端点绕过用户的鉴权选择.
      await response.body?.cancel().catch(() => {});
      if (response.status === 402) {
        throw new Error('Keenable HTTP 402: 额度不足, 请人工充值; 本次请求不会重试');
      }
      if ((response.status === 429 || response.status >= 500) && attempt + 1 < MAX_ATTEMPTS) {
        await waitForRetry(retryDelay(response, attempt), signal);
        continue;
      }
      throw new Error(
        `Keenable HTTP ${response.status}; request_id=${response.headers.get('X-Request-Id') || 'unknown'}`,
      );
    }
    throw new Error('Keenable 请求未完成');
  },
};
