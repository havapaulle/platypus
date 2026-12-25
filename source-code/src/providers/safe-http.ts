export function safeRequestId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return /^[\w.:-]{1,64}$/u.test(trimmed) ? trimmed : undefined;
}

export function extractHeaderRequestId(headers: Headers): string | undefined {
  return safeRequestId(headers.get('X-Request-ID') ?? headers.get('X-Request-Id'));
}

export function isRedirectStatus(status: number): boolean {
  return status >= 300 && status < 400;
}

export function formatHttpError(
  status: number,
  requestId?: string,
  options?: { prefix?: string; alwaysIncludeRequestId?: boolean },
): string {
  const prefix = options?.prefix ? `${options.prefix} ` : '';
  if (isRedirectStatus(status)) {
    return `${prefix}HTTP ${status} (redirect not followed)`;
  }
  if (requestId) {
    return `${prefix}HTTP ${status}; request_id=${requestId}`;
  }
  if (options?.alwaysIncludeRequestId) {
    return `${prefix}HTTP ${status}; request_id=unknown`;
  }
  return `${prefix}HTTP ${status}`;
}

export async function fetchStrictJson(
  providerLabel: string,
  request: [string, RequestInit],
  signal: AbortSignal,
): Promise<{ rawResponse: string; value: unknown; requestId?: string }> {
  let response: Response;
  try {
    const [url, init] = request;
    response = await fetch(url, { ...init, redirect: 'manual' });
  } catch {
    signal.throwIfAborted();
    throw new Error(`${providerLabel} 请求连接失败`);
  }
  const requestId = extractHeaderRequestId(response.headers);
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    throw new Error(formatHttpError(response.status, requestId, { prefix: providerLabel }));
  }
  let rawResponse: string;
  let value: unknown;
  try {
    rawResponse = await response.text();
    value = JSON.parse(rawResponse);
  } catch {
    signal.throwIfAborted();
    throw new Error(
      requestId
        ? `${providerLabel} 响应读取或 JSON 解析失败; request_id=${requestId}`
        : `${providerLabel} 响应读取或 JSON 解析失败`,
    );
  }
  return { rawResponse, value, requestId };
}
