import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sanitizeSecretText } from '../providers/safe-http.js';

export type AIFailureCategory =
  | 'ai_config_error'
  | 'ai_timeout'
  | 'ai_upstream_http_error'
  | 'ai_upstream_error'
  | 'ai_invalid_output'
  | 'ai_failed';

export class AIFailureError extends Error {
  readonly category: AIFailureCategory;

  constructor(category: AIFailureCategory, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AIFailureError';
    this.category = category;
  }
}

export function resolveAIErrorLogDir(): string {
  const base = process.env.TMPDIR?.trim() || tmpdir();
  return join(base, 'platypus');
}

function sanitizeChannelLabel(channel: string, secrets: readonly string[]): string {
  // 保留固定字面标签前缀 ai-clean(...)，只对动态模型名脱敏，避免短配置值误伤固定日志标签。
  if (channel === 'ai-clean') {
    return 'ai-clean';
  }
  if (channel.startsWith('ai-clean(') && channel.endsWith(')')) {
    const rawModel = channel.slice('ai-clean('.length, -1);
    const safeModel = sanitizeSecretText(rawModel, secrets).replace(/\r?\n/gu, ' ').trim();
    return safeModel ? `ai-clean(${safeModel})` : 'ai-clean';
  }
  return sanitizeSecretText(channel, secrets).replace(/\r?\n/gu, ' ').trim() || 'ai-clean';
}

export async function writeAIErrorLog(
  channel: string,
  error: unknown,
  secrets: readonly string[] = [],
): Promise<string | null> {
  try {
    const dir = resolveAIErrorLogDir();
    await mkdir(dir, { recursive: true });
    const filePath = join(dir, `ai-errors-log-${randomUUID()}.txt`);
    const timestamp = new Date().toISOString();
    const safeChannel = sanitizeChannelLabel(channel, secrets);
    const rawMessage = error instanceof Error ? error.message : String(error);
    const safeMessage = sanitizeSecretText(rawMessage, secrets).replace(/\r?\n/gu, ' ').trim();
    const line = `${timestamp} : ${safeChannel} : ${safeMessage}\n`;
    await writeFile(filePath, line, { mode: 0o600, encoding: 'utf8' });
    return filePath;
  } catch {
    return null;
  }
}
