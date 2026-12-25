import { cleanSpecialResponse } from './ai/clean.js';
import { AIFailureError, writeAIErrorLog } from './ai/failure.js';
import { CLI_COMMAND } from './command.js';
import { type GetConfig, loadConfig } from './config.js';
import {
  ALL_PROVIDERS,
  SPECIAL_PROVIDER_IDS,
  WEB_PROVIDER_IDS,
  collectConfiguredSecrets,
  getSpecialProvider,
  getWebProvider,
  isSpecialProvider,
  isWebProvider,
} from './providers/registry.js';
import { parseSearchRequest } from './search/options.js';
import { searchService } from './search/run.js';
import { formatProviderHelp } from './search/schema.js';
import type { SpecialProviderDescriptor, SpecialProviderResponse, WebId } from './search/types.js';

const HELP_TEXT = `用法: ${CLI_COMMAND} [全局选项] --provider <渠道|渠道1,渠道2|all> --search <关键词> [--limit 5]
统一网页渠道 (11 家): ${WEB_PROVIDER_IDS.join(', ')}
  --provider 必填：单渠道 (--provider exa)、多渠道逗号 (--provider exa,you) 或全渠道 (--provider all)。
  渠道专属参数: --<渠道>.<字段> <值>（如 --exa.type neural, --exa.contents.text true）。
  多渠道仅开放安全参数；all 不允许渠道专属参数。
  查看单渠道专属参数: ${CLI_COMMAND} --provider <渠道> --help
交集选项:
  --limit <1-50> (默认 5)  --snippet_max_chars <正整数> (默认 1000)  --max_per_host <正整数>
  --include_domains / --exclude_domains (可重复传参或传 JSON 数组)
  --after <YYYY-MM-DD>  --before <YYYY-MM-DD>  --between <YYYY-MM-DD,YYYY-MM-DD> (全部闭区间，含当天/首尾)
  --title_contains <文本>  --url_contains <文本>  --site_path <主机/路径>
全局选项: --env <路径> --ai --prompt <文本> --ai-timeout <秒> --provider-timeout <秒>
特殊显式渠道 (不进 all): ${SPECIAL_PROVIDER_IDS.join(', ')}
  用法: ${CLI_COMMAND} [全局选项] search <${SPECIAL_PROVIDER_IDS.join('|')}> --query <关键词> [渠道参数]
  帮助: ${CLI_COMMAND} search <${SPECIAL_PROVIDER_IDS.join('|')}> --help
列出已配置渠道: ${CLI_COMMAND} [--env <路径>] list（仅检查配置非空，不检查上游连通性）`;

interface WrapperOptions {
  ai: boolean;
  prompt?: string;
  aiTimeout?: string;
  providerTimeout?: string;
  envPaths: string[];
  command: 'list' | 'help' | 'provider-help' | 'special' | 'unified';
  provider?: string;
  providerArgs: string[];
}

function parseWrapper(args: string[]): WrapperOptions {
  const options: WrapperOptions = { ai: false, envPaths: [], command: 'unified', providerArgs: [] };
  for (let index = 0; index < args.length; index++) {
    const option = args[index];
    if (!option) throw new Error('无效参数');

    if (option === '--help') {
      // 检查是否为 --provider <webId> --help
      const provIdx = options.providerArgs.indexOf('--provider');
      const provVal = provIdx !== -1 ? options.providerArgs[provIdx + 1] : undefined;
      if (
        provIdx !== -1 &&
        provVal &&
        options.providerArgs.length === 2 &&
        index + 1 === args.length
      ) {
        options.command = 'provider-help';
        options.provider = provVal;
        return options;
      }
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
      ) {
        throw new Error('list 仅支持 --env <路径>');
      }
      options.command = 'list';
      return options;
    }

    if (option === 'search' && !options.providerArgs.length) {
      options.command = 'special';
      options.provider = args[index + 1];
      if (!options.provider) throw new Error('缺少特殊渠道名称（支持: zhihu, doubao）');
      options.providerArgs = args.slice(index + 2);
      break;
    }

    if (/^--(?:env|ai|prompt|ai-timeout|provider-timeout)=/u.test(option)) {
      throw new Error('全局选项请使用空格分隔参数和值');
    }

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

  if (options.command === 'unified' && !options.providerArgs.length) {
    throw new Error(HELP_TEXT);
  }
  if (options.prompt && !options.ai) throw new Error('--prompt 需要同时启用 --ai');
  if (options.aiTimeout && !options.ai) throw new Error('--ai-timeout 需要同时启用 --ai');
  return options;
}

async function runSpecialSearch(
  descriptor: SpecialProviderDescriptor,
  args: string[],
  getConfig: GetConfig,
  timeoutMilliseconds: number,
): Promise<SpecialProviderResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMilliseconds);
  try {
    const result = await descriptor.run(args, getConfig, controller.signal);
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
    process.stdout.write(`${HELP_TEXT}\n`);
    return;
  }

  if (options.command === 'provider-help') {
    const name = options.provider ?? '';
    if (!isWebProvider(name)) {
      if (isSpecialProvider(name)) {
        throw new Error(`${name} 为特殊显式渠道，请使用: ${CLI_COMMAND} search ${name} --help`);
      }
      throw new Error(`未知网页渠道: ${name}（支持: ${WEB_PROVIDER_IDS.join(', ')}）`);
    }
    process.stdout.write(`${formatProviderHelp(getWebProvider(name as WebId))}\n`);
    return;
  }

  if (options.command === 'special') {
    const name = options.provider ?? '';
    if (!isSpecialProvider(name)) {
      if (isWebProvider(name)) {
        throw new Error(
          `网页渠道 ${name} 已统一至 --provider 入口，请使用: ${CLI_COMMAND} --provider ${name} --search <关键词>`,
        );
      }
      throw new Error(`未知特殊渠道: ${name}（仅支持: ${SPECIAL_PROVIDER_IDS.join(', ')}）`);
    }
    const special = getSpecialProvider(name);
    if (options.providerArgs.length === 1 && options.providerArgs[0] === '--help') {
      process.stdout.write(`${special.help}\n`);
      return;
    }
    const getConfig = await loadConfig(options.envPaths);
    const timeoutMs = parseProviderTimeout(options.providerTimeout);
    const { rawResponse } = await runSpecialSearch(
      special,
      options.providerArgs,
      getConfig,
      timeoutMs,
    );
    if (!options.ai) {
      process.stdout.write(rawResponse);
      return;
    }
    try {
      const cleanableContent = special.extractCleanableContent(rawResponse);
      if (!cleanableContent) {
        throw new AIFailureError('ai_invalid_output', `${special.name} 响应缺少可清洗的正文内容`);
      }
      const text = await cleanSpecialResponse(
        cleanableContent,
        options.prompt,
        getConfig,
        options.aiTimeout,
      );
      process.stdout.write(`${text}\n`);
    } catch (error) {
      const model = getConfig('PLATYPUS_AI_MODEL')?.trim();
      const logPath = await writeAIErrorLog(
        model ? `ai-clean(${model})` : 'ai-clean',
        error,
        collectConfiguredSecrets(getConfig),
      );
      process.stderr.write(
        logPath ? `AI 清洗失败，错误日志见 ${logPath}\n` : 'AI 清洗失败（错误日志写入失败）\n',
      );
      process.stdout.write(rawResponse);
    }
    return;
  }

  const getConfig = await loadConfig(options.envPaths);

  if (options.command === 'list') {
    const configuredProviders = ALL_PROVIDERS.filter((desc) =>
      desc.requiredConfig.every((envVar) => Boolean(getConfig(envVar)?.trim())),
    ).map((desc) => desc.name);
    process.stdout.write(`${JSON.stringify(configuredProviders)}\n`);
    return;
  }

  const providerTimeoutMs = parseProviderTimeout(options.providerTimeout);
  const request = parseSearchRequest(options.providerArgs, getConfig, {
    providerTimeoutMs,
    ai: {
      enabled: options.ai,
      prompt: options.prompt,
      timeoutRaw: options.aiTimeout,
    },
  });

  const response = await searchService.search(request, getConfig);
  process.stdout.write(`${JSON.stringify(response)}\n`);
  if (!response.ok) {
    process.exitCode = 1;
  }
}

function parseProviderTimeout(raw: string | undefined): number {
  const secondsStr = raw ?? '30';
  if (
    !/^\d+$/u.test(secondsStr) ||
    !Number.isSafeInteger(Number(secondsStr)) ||
    Number(secondsStr) < 1 ||
    Number(secondsStr) * 1000 > 2_147_483_647
  ) {
    throw new Error('--provider-timeout 必须为正整数秒且不超过计时器上限');
  }
  return Number(secondsStr) * 1000;
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
