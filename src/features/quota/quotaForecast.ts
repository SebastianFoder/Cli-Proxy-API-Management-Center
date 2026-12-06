import { DAY_MS, HOUR_MS } from '@/utils/time/durations';
import { drainRate, type QuotaSeries, type QuotaSample } from './quotaHistory';

export type TrendPoint = { at: number; value: number | null };
export type BurnWindow = 1 | 3 | 6;

export function quotaTrend(
  series: QuotaSeries[],
  now: number,
  lookback: BurnWindow,
  multiplier: number
) {
  // Each credential counts by its plan size, so the total is one "% left overall" out of 100.
  const weights = series.map(({ weight }) => weight ?? 1);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const capacity = 100;
  const latest = series.map(({ samples }) => samples[samples.length - 1]);
  const observedAt = Math.max(...latest.map(([at]) => at));
  const current =
    latest.reduce((sum, [, remaining], index) => sum + remaining * weights[index], 0) /
    totalWeight;
  const span = (series[0].periodHours ?? 24) < 24 ? 12 * HOUR_MS : 4 * DAY_MS;
  const start = observedAt - span;
  const end = observedAt + span;

  const sampleTimes = [...new Set(series.flatMap(({ samples }) => samples.map(([at]) => at)))]
    .filter((at) => at >= start)
    .sort((a, b) => a - b);
  const cursor = series.map(() => -1);
  const remainingHistory: TrendPoint[] = [];
  const drainHistory: TrendPoint[] = [];
  for (const at of sampleTimes) {
    let remaining = 0;
    let comparable = true;
    let drain = 0;
    let measured = true;
    series.forEach(({ samples }, index) => {
      while (samples[cursor[index] + 1]?.[0] <= at) cursor[index] += 1;
      const sample = samples[cursor[index]];
      if (!sample || (sample[2] !== null && sample[2] <= at && sample[0] !== at)) {
        comparable = false;
        measured = false;
        return;
      }
      remaining += sample[1] * weights[index];
      const rate = drainRate(samples, at, lookback, cursor[index]);
      if (rate === null) measured = false;
      else drain += rate * weights[index];
    });
    remainingHistory.push({ at, value: comparable ? remaining / totalWeight : null });
    drainHistory.push({ at, value: measured ? drain / totalWeight : null });
  }

  const rates = series.map(({ samples }) => drainRate(samples, observedAt, lookback));
  const recent = now - Math.min(...latest.map(([at]) => at)) <= lookback * HOUR_MS;
  const complete = recent && latest.every((sample) => sample[2] === null || sample[2] > observedAt);
  const rate =
    complete && rates.every((value) => value !== null)
      ? rates.reduce<number>((sum, value, index) => sum + (value ?? 0) * weights[index], 0) /
        totalWeight
      : null;
  const projection =
    rate === null
      ? []
      : projectRemaining(
          latest,
          rates.map((value) => (value ?? 0) * multiplier),
          observedAt,
          end,
          weights
        ).map(({ at, value }) => ({ at, value: value === null ? null : value / totalWeight }));

  return {
    capacity,
    current,
    observedAt,
    start,
    end,
    rate,
    remainingHistory,
    drainHistory,
    projection,
    firstEmptyAt: projection.find(({ value }) => value !== null && value < 1e-8)?.at ?? null,
  };
}

/**
 * Project each account's drain and its next reported reset independently. Returns the sum of
 * each account's remaining percentage times its weight (1 when not given).
 */
export function projectRemaining(
  samples: QuotaSample[],
  rates: number[],
  from: number,
  to: number,
  weights: number[] = samples.map(() => 1)
): TrendPoint[] {
  const times = new Set([from, to]);
  const resets = new Set<number>();
  const accounts = samples.map(([, remaining, resetAt], index) => {
    const rate = rates[index] / HOUR_MS;
    const reset = resetAt !== null && resetAt > from && resetAt <= to ? resetAt : null;
    if (reset !== null) {
      times.add(reset);
      resets.add(reset);
      const exhaustedAgain = rate > 0 ? reset + 100 / rate : Infinity;
      if (exhaustedAgain < to) times.add(exhaustedAgain);
    }
    const exhausted = rate > 0 ? from + remaining / rate : Infinity;
    if (exhausted < (reset ?? to)) times.add(exhausted);
    return { remaining, reset, rate, weight: weights[index] };
  });
  const totalAt = (at: number, afterReset: boolean) =>
    accounts.reduce((sum, { remaining, reset, rate, weight }) => {
      const didReset = reset !== null && (reset < at || (afterReset && reset === at));
      const balance = didReset ? 100 - rate * (at - reset) : remaining - rate * (at - from);
      return sum + Math.max(0, balance) * weight;
    }, 0);
  return [...times]
    .sort((a, b) => a - b)
    .flatMap((at) => {
      const point = { at, value: totalAt(at, false) };
      return resets.has(at) ? [point, { at, value: totalAt(at, true) }] : [point];
    });
}
