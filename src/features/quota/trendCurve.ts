import { HOUR_MS } from '@/utils/time/durations';
import type { TrendPoint } from './quotaForecast';

type Reading = { at: number; value: number };
type ScreenPoint = { x: number; y: number };

// A level that holds at least this long stays flat on the chart; shorter steps become a slope.
const HOLD_MS = HOUR_MS;

/** Splits a series into the runs between gaps (null values). */
export function trendRuns(points: TrendPoint[]): Reading[][] {
  const runs: Reading[][] = [[]];
  points.forEach(({ at, value }) => {
    if (value === null) runs.push([]);
    else runs[runs.length - 1].push({ at, value });
  });
  return runs.filter((run) => run.length > 0);
}

/**
 * Keeps the readings that shape the curve: both ends, the first reading of each new level,
 * and the last reading of a level that held for HOLD_MS or longer. The repeated readings of a
 * short level are dropped, so a staircase of 1% steps draws as one slope, while a long pause
 * stays flat and a reset stays steep.
 */
export function keyReadings(run: Reading[]): Reading[] {
  const kept: Reading[] = [];
  run.forEach((reading, index) => {
    const previous = run[index - 1];
    const next = run[index + 1];
    const levelStart = kept[kept.length - 1];
    if (
      !previous ||
      !next ||
      reading.value !== previous.value ||
      (next.value !== reading.value && reading.at - levelStart.at >= HOLD_MS)
    ) {
      kept.push(reading);
    }
  });
  return kept;
}

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * SVG path through the points as a monotone cubic (Fritsch–Carlson, like d3's curveMonotoneX):
 * smooth, but it never bends above or below the readings on either side, so it cannot show
 * more than 100% or less than 0%. `start` is the command for the first point ('L' to continue
 * an open path).
 */
export function curveThrough(points: ScreenPoint[], start: 'M' | 'L' = 'M'): string {
  if (points.length === 0) return '';
  const head = `${start}${round(points[0].x)} ${round(points[0].y)}`;
  if (points.length < 3) {
    return [head, ...points.slice(1).map(({ x, y }) => `L${round(x)} ${round(y)}`)].join(' ');
  }
  const widths = points.slice(1).map((point, index) => point.x - points[index].x);
  const secants = points
    .slice(1)
    .map((point, index) => (widths[index] ? (point.y - points[index].y) / widths[index] : 0));
  const tangents = points.map((_, index) => {
    if (index === 0) return secants[0];
    if (index === points.length - 1) return secants[index - 1];
    const before = secants[index - 1];
    const after = secants[index];
    if (before * after <= 0) return 0;
    const weighted =
      (before * widths[index] + after * widths[index - 1]) / (widths[index - 1] + widths[index]);
    return (
      Math.sign(before) * Math.min(2 * Math.abs(before), 2 * Math.abs(after), Math.abs(weighted))
    );
  });
  const segments = points.slice(1).map((point, index) => {
    const from = points[index];
    const third = widths[index] / 3;
    return (
      `C${round(from.x + third)} ${round(from.y + tangents[index] * third)},` +
      `${round(point.x - third)} ${round(point.y - tangents[index + 1] * third)},` +
      `${round(point.x)} ${round(point.y)}`
    );
  });
  return [head, ...segments].join(' ');
}
