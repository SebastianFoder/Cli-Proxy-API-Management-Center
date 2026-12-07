import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { optionalLocalStorage } from '@/services/storage/optionalLocalStorage';
import type { ClaudeQuotaState, CodexQuotaState, CopilotQuotaState } from '@/types';
import { DAY_MS, HOUR_MS, MINUTE_MS } from '@/utils/time/durations';
import { planWeight } from './planWeight';
import { buildTimelineLane } from './quotaTimelineModel';
import type { QuotaCardState } from './providers';
import type { QuotaProviderType } from './providers/types';

export const SAMPLE_INTERVAL_MS = 15 * MINUTE_MS;
export const QUOTA_HISTORY_MS = 7 * DAY_MS;
const SAMPLE_BUCKET_MS = 5 * MINUTE_MS;
const STORAGE_PREFIX = 'quota-history.v1:';
const PROVIDERS: readonly QuotaProviderType[] = [
  'claude',
  'codex',
  'devin',
  'xai',
  'kimi',
  'copilot',
  'meta',
];

export const supportsQuotaHistory = (provider: QuotaProviderType) => PROVIDERS.includes(provider);

export type QuotaSample = [at: number, remaining: number, resetAt: number | null];
export interface QuotaReading {
  id: string;
  provider: QuotaProviderType;
  periodHours: number | null;
  /** Plan size relative to the provider's base plan (see planWeight). */
  weight: number;
  sample: QuotaSample;
}
export interface QuotaSeries {
  provider: QuotaProviderType;
  periodHours: number | null;
  /** Missing in history saved before plan weights; counts as 1. */
  weight?: number;
  samples: QuotaSample[];
}
export type QuotaHistory = Record<string, QuotaSeries>;
export const EMPTY_QUOTA_HISTORY: QuotaHistory = {};

export function quotaSampleDue(
  now: number,
  lastReading?: number,
  lastAttempt?: number,
  interval = SAMPLE_INTERVAL_MS
) {
  const recent = Math.max(lastReading ?? -Infinity, lastAttempt ?? -Infinity);
  return now - recent >= interval;
}

export function combineQuotaSeries(local?: QuotaSeries, server?: QuotaSeries) {
  if (!local || !server) return local ?? server;
  if (local.provider !== server.provider) return server;
  const weighted = { ...server, weight: server.weight ?? local.weight };
  if (local.periodHours !== server.periodHours) {
    return local.samples[local.samples.length - 1][0] > server.samples[server.samples.length - 1][0]
      ? local
      : weighted;
  }
  const bySlot = new Map<number, QuotaSample>();
  const ordered = [...local.samples, ...server.samples].sort(([a], [b]) => a - b);
  for (const sample of ordered) bySlot.set(Math.floor(sample[0] / SAMPLE_BUCKET_MS), sample);
  return { ...weighted, samples: [...bySlot.values()] };
}

const digest = (value: string) => bytesToHex(sha256(utf8ToBytes(value)).slice(0, 16));
export const quotaHistoryId = (provider: QuotaProviderType, cacheKey: string) =>
  digest(JSON.stringify([provider, cacheKey]));
const storageKey = (apiBase: string) => STORAGE_PREFIX + digest(apiBase);

export function quotaReading(
  provider: QuotaProviderType,
  cacheKey: string,
  quota: QuotaCardState,
  now: number
): QuotaReading | null {
  if (!supportsQuotaHistory(provider) || quota.status !== 'success') return null;

  let remaining: number | null;
  let resetAt: number | null;
  let periodHours: number | null;
  let planType: string | null | undefined;
  if (provider === 'claude' || provider === 'codex') {
    // A Team seat reports plan_team; its organization's Max tier says how big the seat is.
    planType =
      (provider === 'claude' ? (quota as ClaudeQuotaState).maxTier : null) ??
      (quota as ClaudeQuotaState | CodexQuotaState).planType;
    // Account windows stay comparable and include full quotas with an idle reset timer.
    const { windows } = quota as ClaudeQuotaState | CodexQuotaState;
    const ids =
      provider === 'claude' ? ['seven-day', 'five-hour'] : ['weekly', 'monthly', 'five-hour'];
    const window = ids
      .map((id) => windows.find((item) => item.id === id && typeof item.usedPercent === 'number'))
      .find(Boolean);
    if (!window || window.usedPercent == null) return null;
    remaining = 100 - window.usedPercent;
    resetAt = window.resetAtMs ?? null;
    periodHours =
      window.periodHours ?? (window.id === 'five-hour' ? 5 : window.id === 'monthly' ? null : 168);
  } else if (provider === 'copilot') {
    remaining = (quota as CopilotQuotaState).data?.percentRemaining ?? null;
    resetAt = null;
    periodHours = null;
  } else {
    const lane = buildTimelineLane({ provider, quota, name: '', displayName: '' });
    remaining = lane.remaining;
    resetAt = lane.anchorMs;
    periodHours = lane.periodHours;
  }
  if (remaining === null || !Number.isFinite(remaining)) return null;
  return {
    id: quotaHistoryId(provider, cacheKey),
    provider,
    periodHours:
      periodHours && Number.isFinite(periodHours) && periodHours > 0 ? periodHours : null,
    weight: planWeight(provider, planType),
    sample: [
      now,
      Math.min(100, Math.max(0, remaining)),
      resetAt !== null && Number.isFinite(resetAt) && resetAt > now ? resetAt : null,
    ],
  };
}

export function mergeQuotaReadings(history: QuotaHistory, readings: QuotaReading[], now: number) {
  const cutoff = now - QUOTA_HISTORY_MS;
  const next: QuotaHistory = {};
  for (const [id, series] of Object.entries(history)) {
    const samples = series.samples.filter(([at]) => at >= cutoff && at <= now);
    if (samples.length) next[id] = { ...series, samples };
  }
  for (const { id, provider, periodHours, weight, sample } of readings) {
    const prior = next[id];
    if (sample[0] < cutoff || (prior && sample[0] < prior.samples[prior.samples.length - 1][0]))
      continue;
    const samples = prior?.periodHours === periodHours ? prior.samples : [];
    const last = samples[samples.length - 1];
    if (
      last &&
      Math.floor(last[0] / SAMPLE_BUCKET_MS) === Math.floor(sample[0] / SAMPLE_BUCKET_MS)
    ) {
      samples[samples.length - 1] = sample;
    } else {
      samples.push(sample);
    }
    next[id] = { provider, periodHours, weight, samples };
  }
  return next;
}

function isSample(value: unknown): value is QuotaSample {
  if (!Array.isArray(value) || value.length !== 3) return false;
  const [at, remaining, resetAt] = value;
  return (
    Number.isFinite(at) &&
    Number.isFinite(remaining) &&
    remaining >= 0 &&
    remaining <= 100 &&
    (resetAt === null || (Number.isFinite(resetAt) && resetAt > at))
  );
}

function readStorage(key: string): QuotaHistory | undefined {
  try {
    const raw = optionalLocalStorage.getItem(key);
    if (!raw) return undefined;
    const data = JSON.parse(raw) as QuotaHistory;
    return Object.fromEntries(
      Object.entries(data).filter(
        ([id, series]) =>
          /^[0-9a-f]{32}$/.test(id) &&
          series &&
          supportsQuotaHistory(series.provider) &&
          (series.periodHours === null ||
            (Number.isFinite(series.periodHours) && series.periodHours > 0)) &&
          (series.weight === undefined || (Number.isFinite(series.weight) && series.weight > 0)) &&
          Array.isArray(series.samples) &&
          series.samples.every(isSample)
      )
    );
  } catch {
    return undefined;
  }
}

const histories = new Map<string, QuotaHistory>();
const unsaved = new Set<string>();
const listeners = new Set<() => void>();

export function subscribeQuotaHistory(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getQuotaHistory(apiBase: string): QuotaHistory {
  if (!apiBase) return EMPTY_QUOTA_HISTORY;
  if (!histories.has(apiBase)) {
    histories.set(apiBase, readStorage(storageKey(apiBase)) ?? EMPTY_QUOTA_HISTORY);
  }
  return histories.get(apiBase) ?? EMPTY_QUOTA_HISTORY;
}

export function recordQuotaHistory(apiBase: string, readings: (QuotaReading | null)[]) {
  const valid = readings.filter((reading): reading is QuotaReading => reading !== null);
  if (!apiBase || !valid.length) return;
  const key = storageKey(apiBase);
  const saved = unsaved.has(apiBase) ? undefined : readStorage(key);
  const next = mergeQuotaReadings(saved ?? getQuotaHistory(apiBase), valid, Date.now());
  histories.set(apiBase, next);
  try {
    optionalLocalStorage.setItem(key, JSON.stringify(next));
    unsaved.delete(apiBase);
  } catch {
    unsaved.add(apiBase);
  }
  listeners.forEach((listener) => listener());
}

/** Average measured consumption in percentage points per hour over the selected lookback. */
export function drainRate(
  samples: QuotaSample[],
  end: number,
  lookbackHours: number,
  lastIndex = samples.length - 1
) {
  const start = end - lookbackHours * HOUR_MS;
  let elapsed = 0;
  let used = 0;
  for (let i = lastIndex; i > 0; i--) {
    const [at, remaining, nextReset] = samples[i];
    const [previousAt, previous, reset] = samples[i - 1];
    if (at > end) continue;
    if (at <= start) break;
    const span = at - previousAt;
    // A reset or credit grant changes quota independently of consumption.
    if (
      span <= 0 ||
      span > lookbackHours * HOUR_MS ||
      remaining > previous ||
      (reset !== null &&
        (reset <= at || (nextReset !== null && nextReset - reset > SAMPLE_BUCKET_MS)))
    )
      continue;
    const overlap = at - Math.max(start, previousAt);
    elapsed += overlap;
    used += ((previous - remaining) * overlap) / span;
  }
  return elapsed >= SAMPLE_BUCKET_MS ? (used * HOUR_MS) / elapsed : null;
}
