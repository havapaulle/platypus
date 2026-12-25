import type { GetConfig } from '../config.js';
import { ResponseError } from '../search/types.js';
import { safeRequestId } from './safe-http.js';

export type Row = Readonly<Record<string, unknown>>;

export function asRecord(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {};
}

export function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function requireApiKey(getConfig: GetConfig, envName: string): string {
  const key = getConfig(envName)?.trim();
  if (!key) throw new Error(`缺少配置: ${envName}`);
  return key;
}

export function buildHeaders(init: Record<string, string>, envName: string): Headers {
  try {
    return new Headers(init);
  } catch {
    throw new Error(`${envName} 不是有效的鉴权值`);
  }
}

export function endpointUrl(
  baseUrl: string | undefined,
  fallback: string,
  suffix = '/search',
): string {
  const raw = `${(baseUrl?.trim() || fallback).replace(/\/+$/u, '')}${suffix}`;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('上游服务根地址不是有效 URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('上游服务根地址必须使用 http 或 https');
  }
  return parsed.toString();
}

export function assertObjectBody(body: unknown, safeReqId?: string): Row {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ResponseError('invalid_response', 'unexpected response body', {
      requestId: safeReqId,
    });
  }
  return body as Row;
}

export function extractResultsArray(
  body: unknown,
  safeReqId?: string,
  options?: { checkErrorField?: boolean },
): readonly unknown[] {
  const root = assertObjectBody(body, safeReqId);
  if (options?.checkErrorField !== false && root.error) {
    throw new ResponseError('upstream_error', undefined, {
      requestId: safeRequestId(root.request_id) ?? safeReqId,
    });
  }
  if (!Array.isArray(root.results)) {
    throw new ResponseError('invalid_response', 'missing results array', {
      requestId: safeRequestId(root.request_id) ?? safeReqId,
    });
  }
  return root.results;
}
