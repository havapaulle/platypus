#!/usr/bin/env node
'use strict';

// 豆包搜索独立客户端：--json 为完整上游请求体文件，原样 POST 并原样返回响应体。
// 只读取进程环境 PLATYPUS_DOUBAO_API_KEY，不加载 .env，不补业务字段，不解析响应或判错。

const { closeSync, openSync, readSync, statSync } = require('node:fs');

const ENDPOINT = 'https://open.feedcoopapi.com/search_api/global_search';
const API_KEY_ENV = 'PLATYPUS_DOUBAO_API_KEY';
const MAX_BODY_BYTES = 64 * 1024;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

class ClientError extends Error {
  constructor(category, message, status) {
    super(message);
    this.category = category;
    this.status = status;
  }
}

function readRequestBodyFile(args) {
  if (args.length !== 2 || args[0] !== '--json' || !args[1]) {
    throw new ClientError('args_error', '用法: node scripts/doubao.js --json <请求体文件>');
  }
  const filePath = args[1];
  if (
    filePath.trim() !== filePath ||
    filePath.includes('://') ||
    filePath.startsWith('file:') ||
    filePath.startsWith('/dev/')
  ) {
    throw new ClientError('file_error', '--json 只接受普通本地文件');
  }
  let stat;
  try {
    stat = statSync(filePath);
  } catch {
    throw new ClientError('file_error', '--json 指定的文件不存在或不可读');
  }
  if (!stat.isFile()) throw new ClientError('file_error', '--json 只接受普通本地文件');
  if (stat.size > MAX_BODY_BYTES) throw new ClientError('file_error', '请求体文件超过大小上限');

  const buf = Buffer.alloc(MAX_BODY_BYTES + 1);
  let total = 0;
  try {
    const fd = openSync(filePath, 'r');
    try {
      while (total < buf.length) {
        const bytes = readSync(fd, buf, total, buf.length - total, null);
        if (bytes === 0) break;
        total += bytes;
      }
    } finally {
      closeSync(fd);
    }
  } catch {
    throw new ClientError('file_error', '--json 指定的文件不可读');
  }
  if (total > MAX_BODY_BYTES) throw new ClientError('file_error', '请求体文件超过大小上限');

  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, total));
  } catch {
    throw new ClientError('file_error', '请求体文件不是合法 UTF-8 编码');
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ClientError('file_error', '请求体文件不是合法 JSON');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ClientError('file_error', '请求体文件必须是单一 JSON 对象');
  }
  return text;
}

async function readBoundedBody(response, signal, maxBytes) {
  if (!response.body) return Buffer.alloc(0);
  const status = response.status;
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      total += chunk.length;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new ClientError('too_large', '响应体超过大小上限', status);
      }
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof ClientError) throw error;
    await reader.cancel().catch(() => {});
    throw new ClientError(
      signal.aborted ? 'timeout' : 'read_error',
      signal.aborted ? '读取响应超时' : '读取响应失败',
      status,
    );
  }
  return Buffer.concat(chunks, total);
}

async function post(body, apiKey, options = {}) {
  const endpoint = options.endpoint ?? ENDPOINT;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  const maxResponseBytes = options.maxResponseBytes ?? MAX_RESPONSE_BYTES;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body,
        redirect: 'manual',
        signal: controller.signal,
      });
    } catch {
      throw new ClientError(
        controller.signal.aborted ? 'timeout' : 'network_error',
        controller.signal.aborted ? '请求超时' : '网络请求失败',
      );
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      throw new ClientError('redirect', '上游返回重定向，已拒绝跟随', response.status);
    }
    if (response.status < 200 || response.status >= 300) {
      await response.body?.cancel().catch(() => {});
      throw new ClientError('http_error', '上游返回非 2xx 状态', response.status);
    }
    const buffer = await readBoundedBody(response, controller.signal, maxResponseBytes);
    if (
      buffer.includes(Buffer.from(apiKey, 'utf8')) ||
      buffer.toString('utf8').includes(apiKey)
    ) {
      throw new ClientError('secret_echo', '响应体回显了当前凭据，已阻断整份输出', response.status);
    }
    return { status: response.status, buffer };
  } finally {
    clearTimeout(timer);
  }
}

async function runClient(args, options = {}) {
  const env = options.env ?? process.env;
  const stdout = options.stdout ?? process.stdout;
  if (args.length === 1 && args[0] === '--help') {
    stdout.write(
      [
        '用法: node scripts/doubao.js --json <请求体文件>',
        '',
        '--json 指向一个包含完整上游请求体的本地 JSON 文件（对象），原样作为 POST body。',
        '请求体负责 Query、SearchType、DocCount、ImageFilter 等全部业务字段。',
        `鉴权: 读取进程环境 ${API_KEY_ENV}（不自动加载 .env）。`,
        '成功时把上游原始响应体写到 stdout，退出 0 仅表示 HTTP 成功（含 200 业务错误也原样返回）。',
        '错误写 stderr 并退出 1。',
        '',
      ].join('\n'),
    );
    return;
  }
  const body = readRequestBodyFile(args);
  const apiKey = env[API_KEY_ENV];
  if (!apiKey || !apiKey.trim()) {
    throw new ClientError('config_error', `${API_KEY_ENV} 未配置`);
  }
  const response = await post(body, apiKey.trim(), options);
  stdout.write(response.buffer);
}

if (require.main === module) {
  runClient(process.argv.slice(2)).catch((error) => {
    const category = error instanceof ClientError ? error.category : 'unexpected_error';
    const status = error instanceof ClientError && error.status ? ` (HTTP ${error.status})` : '';
    const message = error instanceof ClientError ? error.message : '客户端内部错误';
    process.stderr.write(`doubao ${category}${status}: ${message}\n`);
    process.exitCode = 1;
  });
} else {
  module.exports = { ClientError, ENDPOINT, API_KEY_ENV, readRequestBodyFile, post, runClient };
}
