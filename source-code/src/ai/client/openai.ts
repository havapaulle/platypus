import { setTimeout as sleep } from 'node:timers/promises';
import { readServerSentEvents } from './sse.js';

type GetConfig = (name: string) => string | undefined;
const MAX_RETRIES = 2;
const MAX_TIMER_MILLISECONDS = 2_147_483_647;

interface ChatChoice {
  index?: number;
  message?: { role?: string; content?: string | null };
  delta?: { role?: string; content?: string | null };
  finish_reason?: string | null;
}

interface ChatResponse {
  choices?: ChatChoice[];
  error?: { message?: string } | string;
}

function openAIBaseURL(configuredURL: string): string {
  const url = new URL(configuredURL);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('PLATYPUS_AI_BASE_URL 必须使用 http 或 https');
  }
  const segments = url.pathname.split('/').filter(Boolean);
  segments.pop();
  url.pathname = `/${[...segments, 'v1'].join('/')}`;
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/$/u, '');
}

function shouldRetry(response: Response): boolean {
  const directive = response.headers.get('x-should-retry');
  if (directive === 'true') return true;
  if (directive === 'false') return false;
  return [408, 409, 429].includes(response.status) || response.status >= 500;
}

function retryDelay(attempt: number, headers?: Headers): number {
  let milliseconds: number | undefined;
  const retryAfterMilliseconds = headers?.get('retry-after-ms');
  if (retryAfterMilliseconds) milliseconds = Number.parseFloat(retryAfterMilliseconds);
  const retryAfter = headers?.get('retry-after');
  if (retryAfter && !milliseconds) {
    const seconds = Number.parseFloat(retryAfter);
    milliseconds = Number.isNaN(seconds) ? Date.parse(retryAfter) - Date.now() : seconds * 1000;
  }
  if (milliseconds !== undefined && Number.isFinite(milliseconds)) {
    return Math.max(0, milliseconds);
  }
  return Math.min(500 * 2 ** attempt, 8000) * (1 - Math.random() * 0.25);
}

async function waitForRetry(milliseconds: number, signal: AbortSignal): Promise<void> {
  // 服务端可以要求长时间等待, 分段计时避免 Node 将超大计时值截成 1ms; AI 总超时仍可取消。
  let remainingMilliseconds = milliseconds;
  while (remainingMilliseconds > MAX_TIMER_MILLISECONDS) {
    await sleep(MAX_TIMER_MILLISECONDS, undefined, { signal });
    remainingMilliseconds -= MAX_TIMER_MILLISECONDS;
  }
  await sleep(remainingMilliseconds, undefined, { signal });
}

async function requestCompletion(
  url: string,
  init: RequestInit,
  signal: AbortSignal,
): Promise<Response> {
  // 在重试循环外校验鉴权等 Header, 避免把配置格式错误当作网络连接失败重试。
  const headers = new Headers(init.headers);
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    let response: Response;
    try {
      response = await fetch(url, { ...init, headers, signal });
    } catch (error) {
      if (signal.aborted || attempt === MAX_RETRIES) throw error;
      await waitForRetry(retryDelay(attempt), signal);
      continue;
    }
    if (response.ok) return response;
    const rawResponse = await response.text();
    if (attempt === MAX_RETRIES || !shouldRetry(response)) {
      throw new Error(`AI 上游 HTTP ${response.status}: ${rawResponse}`);
    }
    await waitForRetry(retryDelay(attempt, response.headers), signal);
  }
}

function parseChatResponse(rawResponse: string): ChatResponse {
  const value: unknown = JSON.parse(rawResponse);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('AI 响应必须为 JSON 对象');
  }
  const response = value as ChatResponse;
  if (response.error) {
    const message = typeof response.error === 'string' ? response.error : response.error.message;
    throw new Error(`AI 上游错误: ${message || JSON.stringify(response.error)}`);
  }
  if (response.choices !== undefined && !Array.isArray(response.choices)) {
    throw new Error('AI 响应的 choices 必须为数组');
  }
  return response;
}

async function readCompletionStream(response: Response, signal: AbortSignal): Promise<string> {
  const fragments: string[] = [];
  let finishReason: string | undefined;
  let role: string | undefined;
  let receivedDone = false;
  // 响应正文开始后不重放请求, 避免重复生成、重复计费或把不完整结果误当成成功。
  for await (const event of readServerSentEvents(response, signal)) {
    if (event.event === 'error') throw new Error(`AI 流式错误: ${event.data}`);
    if (event.data === '[DONE]') {
      receivedDone = true;
      break;
    }
    const chunk = parseChatResponse(event.data);
    for (const choice of chunk.choices ?? []) {
      if (choice.index !== 0) continue;
      if (choice.finish_reason === 'error') throw new Error('AI 流式响应以错误结束');
      // 保留原客户端对 length 等模型主动结束原因的处理, 传输中断仍需要单独报错。
      if (choice.finish_reason) finishReason = choice.finish_reason;
      if (choice.delta?.role !== undefined) {
        if (choice.delta.role !== 'assistant') throw new Error('AI 流式消息 role 必须为 assistant');
        role = choice.delta.role;
      }
      const content = choice.delta?.content;
      if (content !== undefined && content !== null) {
        if (typeof content !== 'string') throw new Error('AI 流式 content 必须为字符串');
        fragments.push(content);
      }
    }
  }
  if (!receivedDone) throw new Error('AI 流式响应提前结束, 缺少 [DONE]');
  if (!finishReason) throw new Error('AI 流式响应未完整结束, 缺少 finish_reason');
  if (!role) throw new Error('AI 流式响应缺少消息 role');
  return fragments.join('');
}

export async function cleanWithOpenAI(
  instruction: string,
  input: string,
  getConfig: GetConfig,
  streamEnabled: boolean,
  signal: AbortSignal,
): Promise<string | undefined> {
  const apiKey = getConfig('PLATYPUS_AI_API_KEY');
  const model = getConfig('PLATYPUS_AI_MODEL');
  if (!apiKey || !model) throw new Error('缺少配置: PLATYPUS_AI_API_KEY 或 PLATYPUS_AI_MODEL');
  const configuredURL = getConfig('PLATYPUS_AI_BASE_URL');
  const baseURL = configuredURL ? openAIBaseURL(configuredURL) : 'https://api.openai.com/v1';
  const response = await requestCompletion(
    `${baseURL}/chat/completions`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: streamEnabled ? 'text/event-stream' : 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: instruction },
          { role: 'user', content: input },
        ],
        stream: streamEnabled,
      }),
    },
    signal,
  );
  if (streamEnabled) return readCompletionStream(response, signal);
  const completion = parseChatResponse(await response.text());
  if (completion.choices?.[0]?.message?.role !== 'assistant') {
    throw new Error('AI 消息 role 必须为 assistant');
  }
  const content = completion.choices?.[0]?.message?.content;
  if (content !== undefined && content !== null && typeof content !== 'string') {
    throw new Error('AI 响应的 content 必须为字符串');
  }
  return content ?? undefined;
}
