import { isRecord } from '@/utils/helpers';
import { apiClient } from './client';

export interface ModelUsageTotals {
  requests: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  estimatedUsd: number;
  pricedRequests: number;
  unpricedRequests: number;
}

export interface ModelUsageRow extends ModelUsageTotals {
  provider: string;
  model: string;
  effort: string;
  firstRecordedAt: string;
}

export interface ModelUsageSnapshot {
  enabled: boolean;
  rows: ModelUsageRow[];
}

function readRow(row: unknown): ModelUsageRow {
  if (
    !isRecord(row) ||
    typeof row.provider !== 'string' ||
    typeof row.model !== 'string' ||
    typeof row.effort !== 'string' ||
    typeof row.first_recorded_at !== 'string'
  ) {
    throw new Error('Invalid model usage row');
  }
  const number = (key: string) => {
    const value = row[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new Error(`Invalid model usage field: ${key}`);
    }
    return value;
  };
  return {
    provider: row.provider,
    model: row.model,
    effort: row.effort,
    firstRecordedAt: row.first_recorded_at,
    requests: number('requests'),
    inputTokens: number('input_tokens'),
    cachedInputTokens: number('cached_input_tokens'),
    outputTokens: number('output_tokens'),
    reasoningTokens: number('reasoning_tokens'),
    totalTokens: number('total_tokens'),
    estimatedUsd: number('estimated_usd'),
    pricedRequests: number('priced_requests'),
    unpricedRequests: number('unpriced_requests'),
  };
}

export async function fetchModelUsage(signal?: AbortSignal): Promise<ModelUsageSnapshot> {
  const data = await apiClient.get('/observability/usage/models', { signal });
  if (!isRecord(data) || typeof data.enabled !== 'boolean' || !Array.isArray(data.rows)) {
    throw new Error('Invalid model usage response');
  }
  return { enabled: data.enabled, rows: data.rows.map(readRow) };
}
