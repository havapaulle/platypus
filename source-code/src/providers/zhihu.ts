import { CLI_COMMAND } from '../command.js';
import type { SpecialProviderDescriptor } from '../search/types.js';
import { getQuery, parseOptions } from './arguments.js';
import { asRecord, requireApiKey } from './helpers.js';
import { requestJson } from './request.js';

const DEFAULT_MODEL = 'zhida-fast-1p5';
const SUPPORTED_MODELS = [DEFAULT_MODEL, 'zhida-thinking-1p5', 'zhida-agent'];

function extractZhihuCleanableContent(rawResponse: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawResponse);
  } catch {
    return null;
  }
  const root = asRecord(parsed);
  if (!Array.isArray(root.choices)) return null;
  const contents: string[] = [];
  for (const choice of root.choices) {
    const message = asRecord(asRecord(choice).message);
    if (typeof message.content === 'string' && message.content.trim()) {
      contents.push(message.content.trim());
    }
  }
  return contents.length > 0 ? contents.join('\n\n') : null;
}

export const zhihuDescriptor: SpecialProviderDescriptor<'zhihu'> = {
  name: 'zhihu',
  kind: 'special',
  listOrder: 12,
  requiredConfig: ['PLATYPUS_ZHIHU_API_KEY'],
  help: `${CLI_COMMAND} search zhihu --query <文本> [--model ${DEFAULT_MODEL}]\n特殊显式渠道（不进入统一网页搜索/all）。仅接受 --query 和 --model; --query 映射为一条 user 消息, 固定使用 stream=false, 返回知乎直答原始响应 JSON。\n模型: ${SUPPORTED_MODELS.join(', ')}; 默认依次使用 --model、PLATYPUS_ZHIHU_MODEL、${DEFAULT_MODEL}。`,
  async run(args, getConfig, signal) {
    const options = parseOptions(args);
    const query = getQuery(options);
    if (Object.keys(options).some((option) => option !== 'query' && option !== 'model')) {
      throw new Error('知乎直答目前只接受 --query 和 --model');
    }
    const model =
      options.model === undefined
        ? getConfig('PLATYPUS_ZHIHU_MODEL') || DEFAULT_MODEL
        : options.model;
    if (typeof model !== 'string' || !SUPPORTED_MODELS.includes(model)) {
      throw new Error(`--model 或 PLATYPUS_ZHIHU_MODEL 必须为: ${SUPPORTED_MODELS.join(', ')}`);
    }
    const rawResponse = await requestJson('https://developer.zhihu.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${requireApiKey(getConfig, 'PLATYPUS_ZHIHU_API_KEY')}`,
        'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
      },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: query }], stream: false }),
      signal,
    });
    return { query, rawResponse };
  },
  extractCleanableContent: extractZhihuCleanableContent,
};
