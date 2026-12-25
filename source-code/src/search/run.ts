import type { GetConfig } from '../config.js';
import { type ProviderFailure, type ProviderSkip, type SkipReason, prepare } from './adapters.js';
import { parseSearch } from './options.js';
import { fuse } from './results.js';

export async function unified(args: string[], getConfig: GetConfig, timeout: number) {
  const s = parseSearch(args, getConfig);
  const adapters = s.names.map((name) => prepare(name, s, getConfig, timeout));
  const providers = Object.fromEntries(adapters.map(({ name, info }) => [name, info]));
  let used_provider = null;
  const successes = [];
  const failures: ProviderFailure[] = [];
  if (s.mode === 'priority') {
    for (const adapter of adapters) {
      const result = await adapter.run();
      if (result.ok) {
        successes.push(result);
        used_provider = adapter.name;
        break;
      }
      if (result.fail) failures.push(result.fail);
    }
  } else {
    const responses = await Promise.all(adapters.map((adapter) => adapter.run()));
    for (const result of responses) {
      if (result.ok) successes.push(result);
      else if (result.fail) failures.push(result.fail);
    }
  }
  const skipped: ProviderSkip[] = adapters
    .filter(({ info }) => info.status === 'skipped')
    .map(({ name, info }) => ({
      provider: name,
      reason: (info.reason ?? 'not_needed') as SkipReason,
    }));
  const ok = successes.length > 0;
  const votes = successes.flatMap((result) => result.votes);
  const { results, unique_candidates } = fuse(s, votes, providers);
  const shortfall = s.limit - results.length;
  const output = {
    mode: s.mode,
    used_provider,
    providers,
    failures,
    skipped,
    limit: s.limit,
    unique_candidates,
    results,
    shortfall,
    shortfall_reason: shortfall
      ? ok
        ? '候选经筛选、去重及主机限额后不足；未补发请求'
        : '没有成功渠道，请检查 failures 和 skipped'
      : null,
  };
  return { ok, query: s.query, rawResponse: `${JSON.stringify(output)}\n` };
}
