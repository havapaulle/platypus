import { CLI_COMMAND } from '../command.js';
import { getQuery, parseOptions, requireKey } from './arguments.js';
import { requestJson } from './request.js';
import type { SearchProvider } from './types.js';

const DEFAULT_MODEL = 'zhida-fast-1p5';
const SUPPORTED_MODELS = [DEFAULT_MODEL, 'zhida-thinking-1p5', 'zhida-agent'];

export const zhihu: SearchProvider = {
  help: `${CLI_COMMAND} search zhihu --query <文本> [--model ${DEFAULT_MODEL}]\n仅接受 --query 和 --model; --query 映射为一条 user 消息, 固定使用 stream=false, 返回知乎直答原始响应 JSON。\n模型: ${SUPPORTED_MODELS.join(', ')}; 默认依次使用 --model、PLATYPUS_ZHIHU_MODEL、${DEFAULT_MODEL}。`,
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
        Authorization: `Bearer ${requireKey(getConfig, 'PLATYPUS_ZHIHU_API_KEY')}`,
        'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
      },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: query }], stream: false }),
      signal,
    });
    return { query, rawResponse };
  },
};
