import { cleanResponse } from './ai/clean.js';
import { saveAIFailure } from './ai/failure.js';
import { CLI_COMMAND } from './command.js';
import { type GetConfig, loadConfig } from './config.js';
import { anysearch } from './providers/anysearch.js';
import { brave } from './providers/brave.js';
import { doubao } from './providers/doubao.js';
import { epochal } from './providers/epochal.js';
import { exa } from './providers/exa.js';
// beta: jina 暂时关闭（2026-12-25 Zen 决定：无 key、未实测），不注册。恢复时取消下面三处注释。
// import { jina } from './providers/jina.js';
import { keenable } from './providers/keenable.js';
import { linkup } from './providers/linkup.js';
import { ollama } from './providers/ollama.js';
import { parallel } from './providers/parallel.js';
import { perplexity } from './providers/perplexity.js';
import { tavily } from './providers/tavily.js';
import { tinyfish } from './providers/tinyfish.js';
import type { ProviderResponse, SearchProvider } from './providers/types.js';
import { you } from './providers/you.js';
import { zhihu } from './providers/zhihu.js';
import { candidates } from './search/options.js';
import { unified } from './search/run.js';

const providers: Record<string, SearchProvider> = {
  anysearch,
  brave,
  doubao,
  epochal,
  exa,
  // jina, // beta: 暂时关闭，不注册
  keenable,
  linkup,
  ollama,
  parallel,
  perplexity,
  tavily,
  tinyfish,
  you,
  zhihu,
};
const requiredProviderConfig: Record<keyof typeof providers, string> = {
  anysearch: 'PLATYPUS_ANYSEARCH_API_KEY',
  brave: 'PLATYPUS_BRAVE_API_KEY',
  doubao: 'PLATYPUS_DOUBAO_API_KEY',
  epochal: 'PLATYPUS_EPOCHAL_API_KEY',
  exa: 'PLATYPUS_EXA_API_KEY',
  // jina: 'PLATYPUS_JINA_API_KEY', // beta: 暂时关闭
  keenable: 'PLATYPUS_KEENABLE_API_KEY',
  linkup: 'PLATYPUS_LINKUP_API_KEY',
  ollama: 'PLATYPUS_OLLAMA_API_KEY',
  parallel: 'PLATYPUS_PARALLEL_API_KEY',
  perplexity: 'PLATYPUS_PERPLEXITY_API_KEY',
  tavily: 'PLATYPUS_TAVILY_API_KEY',
  tinyfish: 'PLATYPUS_TINYFISH_API_KEY',
  you: 'PLATYPUS_YOU_API_KEY',
  zhihu: 'PLATYPUS_ZHIHU_API_KEY',
};
const help = `用法: ${CLI_COMMAND} [全局选项] [--provider all|exa,tavily|exa] --search <关键词> [--limit 5]
统一渠道: ${candidates.join(', ')}。省略 --provider 按优先级降级；多家并发融合；仅单家可追加原生参数。
交集选项: --include_domains / --exclude_domains (JSON 数组), --snippet_max_chars, --after / --before (YYYY-MM-DD), --title_contains, --url_contains, --site_path, --max_per_host
全局选项: --env <路径> --ai --prompt <文本> --ai-timeout <秒> --provider-timeout <秒>
原生用法: ${CLI_COMMAND} [全局选项] search <provider> --query <关键词> [provider 参数]
Provider: ${Object.keys(providers).join(', ')}
查询选项: ${CLI_COMMAND} search <provider> --help
${CLI_COMMAND} [--env <路径>] list 仅列出已配置 Provider，不检查上游连通性。`;

interface WrapperOptions {
  ai: boolean;
  prompt?: string;
  aiTimeout?: string;
  providerTimeout?: string;
  envPaths: string[];
  command: 'list' | 'help' | 'native' | 'unified';
  provider?: string;
  providerArgs: string[];
}

function parseWrapper(args: string[]): WrapperOptions {
  const options: WrapperOptions = { ai: false, envPaths: [], command: 'unified', providerArgs: [] };
  for (let index = 0; index < args.length; index++) {
    const option = args[index];
    if (!option) throw new Error('无效参数');
    if (option === '--help') {
      options.command = 'help';
      return options;
    }
    if (option === 'list' && !options.providerArgs.length) {
      if (
        index + 1 !== args.length ||
        options.ai ||
        options.prompt ||
        options.aiTimeout ||
        options.providerTimeout
      )
        throw new Error('list 仅支持 --env <路径>');
      options.command = 'list';
      return options;
    }
    if (option === 'search' && !options.providerArgs.length) {
      options.command = 'native';
      options.provider = args[index + 1];
      if (!options.provider) throw new Error('缺少 Provider 名称');
      options.providerArgs = args.slice(index + 2);
      break;
    }
    if (/^--(?:env|ai|prompt|ai-timeout|provider-timeout)=/u.test(option))
      throw new Error('全局选项请使用空格分隔参数和值');
    if (option === '--ai') {
      options.ai = true;
    } else if (['--prompt', '--env', '--ai-timeout', '--provider-timeout'].includes(option)) {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error(`缺少选项值: ${option}`);
      if (option === '--prompt') options.prompt = value;
      else if (option === '--ai-timeout') options.aiTimeout = value;
      else if (option === '--provider-timeout') options.providerTimeout = value;
      else options.envPaths.push(value);
    } else {
      options.providerArgs.push(option);
    }
  }
  if (options.command === 'unified' && !options.providerArgs.length) throw new Error(help);
  if (options.prompt && !options.ai) throw new Error('--prompt 需要同时启用 --ai');
  if (options.aiTimeout && !options.ai) throw new Error('--ai-timeout 需要同时启用 --ai');
  return options;
}

async function nativeSearch(
  adapter: SearchProvider,
  args: string[],
  getConfig: GetConfig,
  timeoutMilliseconds: number,
) {
  const controller = new AbortController();
  // 单次搜索使用同一个取消信号，超时后中止上游请求与响应读取，不影响后续 AI 清洗。
  const timer = setTimeout(() => controller.abort(), timeoutMilliseconds);
  try {
    const result = await adapter.run(args, getConfig, controller.signal);
    if (controller.signal.aborted) throw new Error('上游调用在超时后返回');
    return result;
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`上游调用超时 (${timeoutMilliseconds / 1000} 秒)`, { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function main(): Promise<void> {
  const options = parseWrapper(process.argv.slice(2));
  if (options.command === 'help') {
    process.stdout.write(`${help}\n`);
    return;
  }
  const adapter =
    options.provider && Object.hasOwn(providers, options.provider)
      ? providers[options.provider]
      : undefined;
  if (options.command === 'native' && !adapter)
    throw new Error(`未知 Provider: ${options.provider}`);
  if (adapter && options.providerArgs.length === 1 && options.providerArgs[0] === '--help') {
    process.stdout.write(`${adapter.help}\n`);
    return;
  }
  const getConfig = await loadConfig(options.envPaths);
  if (options.command === 'list') {
    const configuredProviders = Object.keys(providers).filter((provider) => {
      const variable = requiredProviderConfig[provider];
      return variable !== undefined && Boolean(getConfig(variable)?.trim());
    });
    process.stdout.write(`${JSON.stringify(configuredProviders)}\n`);
    return;
  }
  const providerTimeoutSeconds = options.providerTimeout ?? '30';
  if (
    !/^\d+$/u.test(providerTimeoutSeconds) ||
    !Number.isSafeInteger(Number(providerTimeoutSeconds)) ||
    Number(providerTimeoutSeconds) < 1 ||
    Number(providerTimeoutSeconds) * 1000 > 2_147_483_647
  ) {
    throw new Error('--provider-timeout 必须为正整数秒且不超过计时器上限');
  }
  const timeoutMilliseconds = Number(providerTimeoutSeconds) * 1000;
  let result: ProviderResponse;
  if (adapter) {
    result = await nativeSearch(adapter, options.providerArgs, getConfig, timeoutMilliseconds);
  } else {
    const search = await unified(options.providerArgs, getConfig, timeoutMilliseconds);
    if (!search.ok) {
      process.stdout.write(search.rawResponse);
      process.exitCode = 1;
      return;
    }
    result = search;
  }
  const { query, rawResponse } = result;
  if (!options.ai) {
    process.stdout.write(rawResponse);
    return;
  }
  try {
    const text = await cleanResponse(
      query,
      rawResponse,
      options.prompt,
      getConfig,
      options.aiTimeout,
    );
    process.stdout.write(`${text}\n`);
  } catch (error) {
    const path = await saveAIFailure(options.provider ?? 'unified', error, rawResponse);
    process.stdout.write(`AI处理失败，原始响应与AI错误原因见${path}\n`);
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
