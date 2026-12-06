import { isRecord } from '@/utils/helpers';
import type { QuotaHistory, QuotaSample } from '@/features/quota/quotaHistory';
import { apiClient } from './client';

export interface ServerQuotaHistory {
  enabled: boolean;
  history: QuotaHistory;
  tracked: string[];
}

export async function fetchQuotaHistory(signal?: AbortSignal): Promise<ServerQuotaHistory> {
  const data = await apiClient.get('/observability/usage/quota-history', { signal });
  if (
    !isRecord(data) ||
    typeof data.enabled !== 'boolean' ||
    !isRecord(data.history) ||
    !Array.isArray(data.tracked)
  ) {
    throw new Error('Invalid quota history response');
  }
  const history: QuotaHistory = Object.create(null) as QuotaHistory;
  for (const [index, raw] of Object.entries(data.history)) {
    if (
      !isRecord(raw) ||
      (raw.provider !== 'claude' && raw.provider !== 'codex') ||
      typeof raw.period_hours !== 'number' ||
      !Number.isFinite(raw.period_hours) ||
      raw.period_hours <= 0 ||
      !Array.isArray(raw.samples)
    ) {
      continue;
    }
    const samples = raw.samples.flatMap((sample: unknown): QuotaSample[] => {
      if (
        !isRecord(sample) ||
        typeof sample.at_ms !== 'number' ||
        !Number.isFinite(sample.at_ms) ||
        typeof sample.remaining !== 'number' ||
        !Number.isFinite(sample.remaining) ||
        sample.remaining < 0 ||
        sample.remaining > 100 ||
        (sample.reset_at_ms !== null &&
          (typeof sample.reset_at_ms !== 'number' ||
            !Number.isFinite(sample.reset_at_ms) ||
            sample.reset_at_ms <= sample.at_ms))
      ) {
        return [];
      }
      return [[sample.at_ms, sample.remaining, sample.reset_at_ms]];
    });
    if (samples.length) {
      history[index] = { provider: raw.provider, periodHours: raw.period_hours, samples };
    }
  }
  return {
    enabled: data.enabled,
    history,
    tracked: data.tracked.filter((item): item is string => typeof item === 'string'),
  };
}
