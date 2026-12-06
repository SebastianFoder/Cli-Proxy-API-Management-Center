import { expect, test } from 'bun:test';
import { summarizeModelUsage } from '@/features/quota/modelUsage';
import type { ModelUsageRow } from '@/services/api/modelUsage';

const row = (overrides: Partial<ModelUsageRow> = {}): ModelUsageRow => ({
  provider: 'codex',
  model: 'gpt-6.2-sol',
  effort: 'high',
  firstRecordedAt: '2026-12-06T12:00:00Z',
  requests: 1,
  inputTokens: 100,
  cachedInputTokens: 40,
  outputTokens: 20,
  reasoningTokens: 10,
  totalTokens: 120,
  estimatedUsd: 0.0003,
  pricedRequests: 1,
  unpricedRequests: 0,
  ...overrides,
});

test('ranks provider models and keeps effort totals without double-counting cache or reasoning', () => {
  const rows = [
    row(),
    row({ effort: 'low', firstRecordedAt: '2026-12-06T11:00:00Z' }),
    row({ provider: 'copilot' }),
  ];
  const model = summarizeModelUsage(rows, false, 'totalTokens');
  const effort = summarizeModelUsage(rows, true, 'totalTokens');

  expect(model.ranking.map(({ provider, totalTokens }) => [provider, totalTokens])).toEqual([
    ['codex', 240],
    ['copilot', 120],
  ]);
  expect(effort.ranking).toHaveLength(3);
  expect(effort.ranking.map(({ effort }) => effort)).toEqual(['high', 'low', 'high']);
  expect(model.totals).toEqual(effort.totals);
  expect(model.totals).toMatchObject({
    inputTokens: 300,
    outputTokens: 60,
    reasoningTokens: 30,
    cachedInputTokens: 120,
    totalTokens: 360,
  });
  expect(model.firstRecordedAt).toBe(Date.parse('2026-12-06T11:00:00Z'));
});

test('can rank by requests or API cost and places unpriced models last by cost', () => {
  const rows = [
    row({ model: 'more-requests', requests: 3 }),
    row({ model: 'higher-cost', estimatedUsd: 0.0009 }),
    row({
      model: 'unpriced',
      requests: 4,
      pricedRequests: 0,
      unpricedRequests: 4,
      estimatedUsd: 0,
    }),
  ];
  const byRequests = summarizeModelUsage(rows, false, 'requests');
  const byCost = summarizeModelUsage(rows, false, 'estimatedUsd');
  expect(byRequests.ranking.map(({ model }) => model)).toEqual([
    'unpriced',
    'more-requests',
    'higher-cost',
  ]);
  expect(byCost.ranking.map(({ model }) => model)).toEqual([
    'higher-cost',
    'more-requests',
    'unpriced',
  ]);
  expect(byCost.totals.unpricedRequests).toBe(4);
});
