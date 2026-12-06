import { expect, test } from 'bun:test';
import { projectRemaining, quotaTrend } from '@/features/quota/quotaForecast';
import {
  drainRate,
  mergeQuotaReadings,
  quotaReading,
  type QuotaReading,
  type QuotaSeries,
} from '@/features/quota/quotaHistory';
import { DAY_MS, HOUR_MS, MINUTE_MS } from '@/utils/time/durations';
import type { ClaudeQuotaState } from '@/types';

const now = Date.UTC(2026, 11, 6, 12);

test('reads the Claude account window even when a full quota has no reset and a model window does', () => {
  const quota: ClaudeQuotaState = {
    status: 'success',
    windows: [
      {
        id: 'five-hour',
        label: '',
        usedPercent: 20,
        periodHours: 5,
        resetAtMs: now + HOUR_MS,
        resetLabel: '',
      },
      {
        id: 'seven-day-opus',
        label: '',
        usedPercent: 65,
        periodHours: 168,
        resetAtMs: now + DAY_MS,
        resetLabel: '',
      },
      { id: 'seven-day', label: '', usedPercent: 0, resetLabel: '' },
    ],
  };
  const reading = quotaReading('claude', 'private-file.json', quota, now);
  expect(reading?.periodHours).toBe(168);
  expect(reading?.sample).toEqual([now, 100, null]);
  expect(reading?.id).toMatch(/^[a-f0-9]{32}$/);
  expect(quotaReading('claude', 'private-file.json', { status: 'error' }, now)).toBeNull();
});

test('coalesces repeated readings in a bucket and prunes expired points without mutating old snapshots', () => {
  const reading: QuotaReading = {
    id: 'a',
    provider: 'claude',
    periodHours: 168,
    sample: [now, 70, null],
  };
  const prior = mergeQuotaReadings(
    {},
    [{ ...reading, sample: [now - 8 * DAY_MS, 88, null] }, reading],
    now
  );
  expect(prior.a.samples).toEqual([[now, 70, null]]);
  const next = mergeQuotaReadings(
    prior,
    [
      { ...reading, sample: [now + MINUTE_MS, 65, null] },
      { ...reading, sample: [now + 5 * MINUTE_MS, 62, null] },
    ],
    now + 5 * MINUTE_MS
  );
  expect(prior.a.samples).toEqual([[now, 70, null]]);
  expect(next.a.samples).toEqual([
    [now + MINUTE_MS, 65, null],
    [now + 5 * MINUTE_MS, 62, null],
  ]);
});

test('drain uses comparable intervals and ignores scheduled resets and increases', () => {
  const rate = drainRate(
    [
      [now - 3 * HOUR_MS, 80, now - 1.5 * HOUR_MS],
      [now - 2 * HOUR_MS, 70, now - 1.5 * HOUR_MS],
      [now - HOUR_MS, 77, now + 2 * HOUR_MS],
      [now, 72, now + 2 * HOUR_MS],
    ],
    now,
    3
  );
  expect(rate).toBe(7.5);
  expect(
    drainRate(
      [
        [now - 4 * HOUR_MS, 100, null],
        [now, 42, null],
      ],
      now,
      1
    )
  ).toBeNull();
});

test('draws an empty point and an independent jump at the next reported reset', () => {
  const reset = now + 2 * HOUR_MS;
  const points = projectRemaining(
    [
      [now, 30, null],
      [now, 10, reset],
    ],
    [30, 10],
    now,
    now + 3 * HOUR_MS
  );
  expect(points).toEqual([
    { at: now, value: 40 },
    { at: now + HOUR_MS, value: 0 },
    { at: reset, value: 0 },
    { at: reset, value: 100 },
    { at: now + 3 * HOUR_MS, value: 90 },
  ]);
});

test('holds the forecast until the cohort has recent readings and adjusts the predicted slope', () => {
  const series: QuotaSeries = {
    provider: 'codex',
    periodHours: 168,
    samples: [
      [now - HOUR_MS, 60, null],
      [now, 50, null],
    ],
  };
  expect(quotaTrend([series], now, 3, 1).firstEmptyAt).toBe(now + 5 * HOUR_MS);
  expect(quotaTrend([series], now, 3, 2).firstEmptyAt).toBe(now + 2.5 * HOUR_MS);
  expect(quotaTrend([series], now + 4 * HOUR_MS, 3, 2).projection).toEqual([]);
  expect(
    quotaTrend([series, { ...series, samples: [[now, 98, null]] }], now, 3, 1).projection
  ).toEqual([]);
});
