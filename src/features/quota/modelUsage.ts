import type { ModelUsageRow, ModelUsageTotals } from '@/services/api/modelUsage';

export type ModelUsageSort = 'totalTokens' | 'requests' | 'estimatedUsd';

export function summarizeModelUsage(
  rows: ModelUsageRow[],
  byEffort: boolean,
  sortBy: ModelUsageSort
) {
  const totals: ModelUsageTotals = {
    requests: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    estimatedUsd: 0,
    pricedRequests: 0,
    unpricedRequests: 0,
  };
  const fields = Object.keys(totals) as (keyof ModelUsageTotals)[];
  const groups = new Map<string, ModelUsageRow>();
  let firstRecordedAt = Infinity;

  for (const row of rows) {
    const effort = byEffort ? row.effort : '';
    const key = JSON.stringify([row.provider, row.model, effort]);
    const group = groups.get(key);
    if (group) {
      for (const field of fields) group[field] += row[field];
    } else {
      groups.set(key, { ...row, effort });
    }
    for (const field of fields) totals[field] += row[field];

    const recordedAt = Date.parse(row.firstRecordedAt);
    if (Number.isFinite(recordedAt)) firstRecordedAt = Math.min(firstRecordedAt, recordedAt);
  }

  const ranking = Array.from(groups, ([key, row]) => ({ key, ...row }));
  ranking.sort((a, b) => {
    if (sortBy === 'estimatedUsd') {
      const coverage = Number(b.pricedRequests > 0) - Number(a.pricedRequests > 0);
      if (coverage) return coverage;
    }
    return (
      b[sortBy] - a[sortBy] ||
      a.model.localeCompare(b.model) ||
      a.provider.localeCompare(b.provider) ||
      a.effort.localeCompare(b.effort)
    );
  });
  return { totals, ranking, firstRecordedAt };
}
