import { expect, test } from 'bun:test';
import { curveThrough, keyReadings, trendRuns } from '@/features/quota/trendCurve';
import { HOUR_MS, MINUTE_MS } from '@/utils/time/durations';

const every15 = (values: number[]) =>
  values.map((value, index) => ({ at: index * 15 * MINUTE_MS, value }));

test('a staircase of short steps keeps only the start of each step', () => {
  const kept = keyReadings(every15([80, 80, 79, 79, 78, 78]));
  expect(kept.map((reading) => reading.value)).toEqual([80, 79, 78, 78]);
});

test('a level held for an hour keeps its last reading, so a reset after it stays steep', () => {
  const run = every15([35, 35, 35, 35, 35, 85]);
  const kept = keyReadings(run);
  expect(kept).toEqual([run[0], run[4], run[5]]);
  expect(run[4].at - run[0].at).toBe(HOUR_MS);
});

test('gaps split the series into separate runs', () => {
  const runs = trendRuns([
    { at: 0, value: 50 },
    { at: 1, value: null },
    { at: 2, value: 40 },
  ]);
  expect(runs).toEqual([[{ at: 0, value: 50 }], [{ at: 2, value: 40 }]]);
});

test('the curve never bends past the readings on either side', () => {
  const points = [
    { x: 0, y: 200 },
    { x: 3, y: 50 },
    { x: 100, y: 50 },
    { x: 103, y: 10 },
    { x: 400, y: 120 },
  ];
  const controls = [...curveThrough(points).matchAll(/C([^ ]+) ([^,]+),([^ ]+) ([^,]+),/g)];
  controls.forEach((match, index) => {
    const low = Math.min(points[index].y, points[index + 1].y);
    const high = Math.max(points[index].y, points[index + 1].y);
    [Number(match[2]), Number(match[4])].forEach((y) => {
      expect(y).toBeGreaterThanOrEqual(low);
      expect(y).toBeLessThanOrEqual(high);
    });
  });
  expect(controls).toHaveLength(points.length - 1);
});
