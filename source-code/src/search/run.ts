import { cleanUnifiedResults } from '../ai/clean.js';
import type { GetConfig } from '../config.js';
import { prepareBatch } from './executor.js';
import { applyHostLimitDrops, createEmptyStats, freezeStats } from './filter.js';
import { fuseVotes } from './fuse.js';
import type {
  FailureVO,
  OutcomeVO,
  ProviderStatsVO,
  SearchRequestDTO,
  SearchService,
  SkipVO,
  UnifiedResponseDTO,
  VoteVO,
  WebId,
} from './types.js';

export class UnifiedSearchService implements SearchService {
  async search(
    req: SearchRequestDTO,
    getConfig: GetConfig,
    fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  ): Promise<UnifiedResponseDTO> {
    const planned = prepareBatch(req, getConfig);

    // 并发启动所有 ready 渠道，每个渠道拥有独立的超时 AbortSignal
    const tasks = planned.map(async (entry): Promise<OutcomeVO> => {
      if (entry.kind === 'skipped') return entry.outcome;
      const signal = AbortSignal.timeout(req.providerTimeoutMs);
      try {
        return await entry.ready.search({ getConfig, signal, fetch: fetchImpl });
      } catch {
        return {
          status: 'failed',
          provider: entry.provider,
          failure: {
            provider: entry.provider,
            kind: 'invalid_response',
            http_status: null,
            reason: 'unexpected_adapter_error',
          },
          stats: freezeStats(
            createEmptyStats(
              req.selection.mode === 'fusion'
                ? (req.selection.coefficients.get(entry.provider) ?? 1)
                : 1,
              null,
            ),
          ),
        };
      }
    });

    const outcomes = await Promise.all(tasks);

    // 按选择顺序不可变归并三态
    const successfulProviders: WebId[] = [];
    const failures: FailureVO[] = [];
    const skipped: SkipVO[] = [];
    const votes: VoteVO[] = [];

    for (const outcome of outcomes) {
      if (outcome.status === 'ok') {
        successfulProviders.push(outcome.provider);
        votes.push(...outcome.votes);
      } else if (outcome.status === 'failed') {
        failures.push(outcome.failure);
      } else {
        skipped.push(outcome.skip);
      }
    }

    const ok = successfulProviders.length > 0;
    const {
      results: rawResults,
      unique_candidates,
      host_limit_drops,
    } = fuseVotes(req.selection, req.common, votes);

    const providers: Partial<Record<WebId, ProviderStatsVO>> = {};
    for (const outcome of outcomes) {
      const reason =
        outcome.status === 'ok'
          ? null
          : outcome.status === 'failed'
            ? outcome.failure.reason
            : outcome.skip.reason;
      const finalStats = applyHostLimitDrops(
        outcome.stats,
        host_limit_drops.get(outcome.provider) ?? 0,
      );
      providers[outcome.provider] = Object.freeze({
        ...finalStats,
        status: outcome.status,
        reason,
      });
    }

    const shortfall = req.common.limit - rawResults.length;
    const shortfallReason = shortfall
      ? ok
        ? '候选经筛选、去重及主机限额后不足；未补发请求'
        : '没有成功渠道，请检查 failures 和 skipped'
      : null;

    const { results, ai, ai_error_log } = await cleanUnifiedResults(
      rawResults,
      ok,
      req.ai,
      getConfig,
    );

    return {
      schema_version: 2,
      mode: req.selection.mode,
      ok,
      successful_providers: successfulProviders,
      failures,
      skipped,
      providers,
      limit: req.common.limit,
      unique_candidates,
      results,
      shortfall,
      shortfall_reason: shortfallReason,
      ai,
      ai_error_log,
    };
  }
}

export const searchService = new UnifiedSearchService();
