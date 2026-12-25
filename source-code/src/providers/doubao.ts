import { CLI_COMMAND } from '../command.js';
import type { SpecialProviderDescriptor } from '../search/types.js';
import { getQuery, parseOptions } from './arguments.js';
import { asRecord, requireApiKey } from './helpers.js';
import { requestJson } from './request.js';

const IMAGE_FILTER_PREFIX = 'ImageFilter.';
const SUPPORTED_OPTIONS = [
  'query',
  'DocCount',
  'EnableWaiting',
  'MaxWaitTime',
  'ImageFilter.ShortEdgePixelMin',
  'ImageFilter.ShortEdgePixelMax',
  'ImageFilter.AspectRatioMin',
  'ImageFilter.AspectRatioMax',
];

function validateOptions(options: Record<string, unknown>): void {
  if (Object.keys(options).some((option) => !SUPPORTED_OPTIONS.includes(option))) {
    throw new Error(
      `豆包文搜图只接受: ${SUPPORTED_OPTIONS.map((option) => `--${option}`).join(', ')}`,
    );
  }
  const docCount = options.DocCount;
  if (
    docCount !== undefined &&
    (typeof docCount !== 'number' || !Number.isInteger(docCount) || docCount < 1 || docCount > 20)
  ) {
    throw new Error('--DocCount 必须为 1-20 的整数');
  }
  if (options.EnableWaiting !== undefined && typeof options.EnableWaiting !== 'boolean') {
    throw new Error('--EnableWaiting 必须为布尔值');
  }
  const maxWaitTime = options.MaxWaitTime;
  if (
    maxWaitTime !== undefined &&
    (typeof maxWaitTime !== 'number' || !(maxWaitTime > 0) || maxWaitTime > 10000)
  ) {
    throw new Error('--MaxWaitTime 必须为大于 0 且不超过 10000 的毫秒数');
  }
  for (const option of SUPPORTED_OPTIONS) {
    if (!option.startsWith(IMAGE_FILTER_PREFIX)) continue;
    const value = options[option];
    if (value !== undefined && typeof value !== 'number') {
      throw new Error(`--${option} 必须为数字`);
    }
  }
}

function buildRequestBody(options: Record<string, unknown>, query: string): string {
  const body: Record<string, unknown> = { Query: query, SearchType: 'image' };
  const imageFilter: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (key === 'query') continue;
    if (key.startsWith(IMAGE_FILTER_PREFIX)) {
      imageFilter[key.slice(IMAGE_FILTER_PREFIX.length)] = value;
      continue;
    }
    body[key] = value;
  }
  if (Object.keys(imageFilter).length) body.ImageFilter = imageFilter;
  return JSON.stringify(body);
}

function failWithResultError(requestId: string, code: unknown, message: unknown): Error {
  return new Error(`豆包搜索错误 ${String(code)}: ${String(message)}; RequestId=${requestId}`);
}

export const doubaoDescriptor: SpecialProviderDescriptor<'doubao'> = {
  name: 'doubao',
  kind: 'special',
  listOrder: 2,
  requiredConfig: ['PLATYPUS_DOUBAO_API_KEY'],
  help: `${CLI_COMMAND} search doubao --query <文本> [--DocCount 5] [--EnableWaiting] [--MaxWaitTime 5000] [--ImageFilter.ShortEdgePixelMin 512] [--ImageFilter.ShortEdgePixelMax 2048] [--ImageFilter.AspectRatioMin 1.2] [--ImageFilter.AspectRatioMax 2.0]\n特殊显式渠道（不进入统一网页搜索/all）。仅接入豆包搜索 Global 版文搜图, SearchType 固定为 image; 不支持文搜文, 图搜图或 ICP 备站过滤. query 为 1-100 字符, 超长由上游截断.`,
  async run(args, getConfig, signal) {
    const options = parseOptions(args);
    validateOptions(options);
    const query = getQuery(options);
    const apiKey = requireApiKey(getConfig, 'PLATYPUS_DOUBAO_API_KEY');
    const rawResponse = await requestJson('https://open.feedcoopapi.com/search_api/global_search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: buildRequestBody(options, query),
      signal,
    });
    let value: unknown;
    try {
      value = JSON.parse(rawResponse);
    } catch {
      throw new Error('豆包搜索响应不是有效 JSON');
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('豆包搜索响应必须为 JSON 对象');
    }
    const response = value as Record<string, unknown>;
    const metadata = response.ResponseMetadata;
    const requestId =
      metadata && typeof metadata === 'object' && !Array.isArray(metadata)
        ? String((metadata as Record<string, unknown>).RequestId ?? 'unknown')
        : 'unknown';
    if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
      const error = (metadata as Record<string, unknown>).Error;
      if (error && typeof error === 'object' && !Array.isArray(error)) {
        const fields = error as Record<string, unknown>;
        throw failWithResultError(requestId, fields.Code ?? fields.CodeN, fields.Message);
      }
    }
    const result = response.Result;
    if (result === null || result === undefined) {
      throw failWithResultError(requestId, 'unknown', 'Result 为空');
    }
    if (typeof result !== 'object' || Array.isArray(result)) {
      throw new Error('豆包搜索 Result 必须为 JSON 对象');
    }
    const fields = result as Record<string, unknown>;
    if (fields.ErrorCode !== 0) {
      throw failWithResultError(requestId, fields.ErrorCode, fields.ErrorMsg);
    }
    return { query, rawResponse };
  },
  extractCleanableContent(rawResponse) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawResponse);
    } catch {
      return null;
    }
    const result = asRecord(asRecord(parsed).Result);
    if (!Array.isArray(result.Documents)) return null;
    const items: Record<string, unknown>[] = [];
    for (const rawDoc of result.Documents) {
      const doc = asRecord(rawDoc);
      const snippet = doc.Snippet;
      if (Array.isArray(snippet)) {
        for (const rawEntry of snippet) {
          const entry = asRecord(rawEntry);
          const image = asRecord(entry.Image);
          const imageUrl = typeof image.ImageUrl === 'string' ? image.ImageUrl.trim() : '';
          const alt = typeof image.Alt === 'string' ? image.Alt.trim() : '';
          if (imageUrl || alt) {
            const projected: Record<string, unknown> = {};
            if (imageUrl) projected.image_url = imageUrl;
            if (alt) projected.alt = alt;
            if (typeof image.Width === 'number') projected.width = image.Width;
            if (typeof image.Height === 'number') projected.height = image.Height;
            items.push(projected);
            continue;
          }
          const text =
            typeof entry.Text === 'string'
              ? entry.Text.trim()
              : typeof entry.Content === 'string'
                ? entry.Content.trim()
                : '';
          if (text) items.push({ text });
        }
      } else if (typeof snippet === 'string' && snippet.trim()) {
        items.push({ text: snippet.trim() });
      }
    }
    return items.length > 0 ? JSON.stringify(items) : null;
  },
};
