import { CLI_COMMAND } from '../command.js';
import { getQuery, parseOptions, requireKey } from './arguments.js';
import { requestJson } from './request.js';
import type { BuildRequest, SearchProvider } from './types.js';

export const braveRequest: BuildRequest = (options, getConfig, signal) => {
  const baseUrl = getConfig('PLATYPUS_BRAVE_BASE_URL') ?? 'https://api.search.brave.com';
  const url = new URL(`${baseUrl.replace(/\/+$/u, '')}/res/v1/web/search`);
  for (const [name, value] of Object.entries(options)) {
    url.searchParams.set(name, typeof value === 'string' ? value : JSON.stringify(value));
  }
  return [
    url.toString(),
    {
      headers: {
        Accept: 'application/json',
        'X-Subscription-Token': requireKey(getConfig, 'PLATYPUS_BRAVE_API_KEY'),
      },
      signal,
    },
  ];
};

export const brave: SearchProvider = {
  help: `${CLI_COMMAND} search brave --query <文本> [--count 5] [--country US] [--search_lang en]\n其余选项使用 Brave Web Search 的 URL 参数名。`,
  async run(args, getConfig, signal) {
    const options = parseOptions(args, 'q');
    const query = getQuery(options, 'q');
    const rawResponse = await requestJson(...braveRequest(options, getConfig, signal));
    return { query, rawResponse };
  },
};
