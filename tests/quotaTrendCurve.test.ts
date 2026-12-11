import { expect, test } from 'bun:test';
import { curveThrough, smoothRun, trendRuns } from '@/features/quota/trendCurve';
import { HOUR_MS, MINUTE_MS } from '@/utils/time/durations';

const every15 = (values: number[]) =>
  values.map((value, index) => ({ at: index * 15 * MINUTE_MS, value }));

test('a staircase of 1% steps smooths into a steady decline, up to the newest reading', () => {
  const run = every15([80, 80, 80, 80, 79, 79, 79, 79, 78, 78, 78, 78, 77]);
  const values = smoothRun(run, HOUR_MS, true).map((reading) => reading.value);
  values.slice(1).forEach((value, index) => expect(value).toBeLessThan(values[index]));
  values.forEach((value) => expect(value).toBeGreaterThanOrEqual(77));
});

test('a reset stays a jump, and the smoothing never leaves the measured range', () => {
  const values = smoothRun(every15([40, 39, 38, 37, 36, 35, 85, 85, 84, 84]), HOUR_MS, true).map(
    (reading) => reading.value
  );
  expect(values[6] - values[5]).toBe(50);
  values.slice(0, 6).forEach((value) => expect(value).toBeLessThanOrEqual(40));
  values.slice(6).forEach((value) => expect(value).toBeGreaterThanOrEqual(84));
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
