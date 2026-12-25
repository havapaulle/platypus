import type { CommonDTO, ResultVO, Selection, VoteVO, WebId } from './types.js';

export interface FuseOutput {
  readonly results: readonly ResultVO[];
  readonly unique_candidates: number;
  readonly host_limit_drops: ReadonlyMap<WebId, number>;
}

export function fuseVotes(
  selection: Selection,
  common: CommonDTO,
  votes: readonly VoteVO[],
): FuseOutput {
  const groups = new Map<string, VoteVO[]>();
  for (const vote of votes) {
    const group = groups.get(vote.canonicalUrl);
    if (group) group.push(vote);
    else groups.set(vote.canonicalUrl, [vote]);
  }

  const ranked = Array.from(groups.values(), (group) => {
    const best = group.reduce((a, b) => (a.source_rank <= b.source_rank ? a : b));
    const score = group.reduce((total, v) => total + v.contribution, 0);
    return { group, best, score };
  });

  if (selection.mode === 'fusion') {
    ranked.sort(
      (a, b) =>
        b.score - a.score ||
        a.best.source_rank - b.best.source_rank ||
        (a.best.canonicalUrl < b.best.canonicalUrl ? -1 : 1),
    );
  } else {
    ranked.sort((a, b) => a.best.source_rank - b.best.source_rank);
  }

  const hostCounts = new Map<string, number>();
  const hostLimitDrops = new Map<WebId, number>();
  const results: ResultVO[] = [];

  for (const { group, best, score } of ranked) {
    const used = hostCounts.get(best.host) ?? 0;
    if (common.maxPerHost !== undefined && used >= common.maxPerHost) {
      for (const vote of group) {
        hostLimitDrops.set(vote.provider, (hostLimitDrops.get(vote.provider) ?? 0) + 1);
      }
      continue;
    }
    hostCounts.set(best.host, used + 1);

    const sourceRanks: Partial<Record<WebId, number>> = {};
    for (const vote of group) {
      sourceRanks[vote.provider] = vote.source_rank;
    }

    results.push({
      rank: results.length + 1,
      score: selection.mode === 'fusion' ? score : null,
      url: best.hit.url,
      title: best.hit.title,
      snippet: best.hit.snippet,
      truncated: best.hit.truncated,
      published_at:
        best.hit.published_at ?? group.find((v) => v.hit.published_at)?.hit.published_at ?? null,
      providers: group.map((v) => v.provider),
      source_ranks: sourceRanks,
    });

    if (results.length === common.limit) break;
  }

  return {
    results,
    unique_candidates: groups.size,
    host_limit_drops: hostLimitDrops,
  };
}
