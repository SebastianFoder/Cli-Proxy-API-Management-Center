import type { TrendPoint } from './quotaForecast';

type Reading = { at: number; value: number };
type ScreenPoint = { x: number; y: number };

// A rise of this many points between two readings is a reset; the average never crosses it.
const RESET_RISE = 2;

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
 * Smooths a run with a local line fit (LOESS-style): each reading becomes the value at its time
 * of a straight line fitted to the readings within `windowMs` on each side, weighted by a
 * triangle. A fitted line, unlike a plain average, does not lag at the ends, so the newest
 * reading is smoothed too, and a straight decline is left as it is. The result is clamped to the
 * readings in the window, so it never shows more or less than was measured. With
 * `breakOnReset`, a rise of RESET_RISE or more starts a new piece, so a reset stays a jump
 * instead of being smoothed into a slope.
 */
export function smoothRun(run: Reading[], windowMs: number, breakOnReset: boolean): Reading[] {
  const pieces: Reading[][] = [];
  run.forEach((reading, index) => {
    const previous = run[index - 1];
    if (!previous || (breakOnReset && reading.value - previous.value >= RESET_RISE)) {
      pieces.push([]);
    }
    pieces[pieces.length - 1].push(reading);
  });
  return pieces.flatMap((piece) =>
    piece.map((reading) => {
      const near = piece
        .map(({ at, value }) => ({
          offset: at - reading.at,
          value,
          weight: 1 - Math.abs(at - reading.at) / windowMs,
        }))
        .filter(({ weight }) => weight > 0);
      const total = near.reduce((sum, { weight }) => sum + weight, 0);
      const meanOffset = near.reduce((sum, n) => sum + n.weight * n.offset, 0) / total;
      const meanValue = near.reduce((sum, n) => sum + n.weight * n.value, 0) / total;
      const spread = near.reduce((sum, n) => sum + n.weight * (n.offset - meanOffset) ** 2, 0);
      const slope = spread
        ? near.reduce(
            (sum, n) => sum + n.weight * (n.offset - meanOffset) * (n.value - meanValue),
            0
          ) / spread
        : 0;
      const values = near.map(({ value }) => value);
      const fitted = meanValue - slope * meanOffset;
      return {
        at: reading.at,
        value: Math.min(Math.max(fitted, Math.min(...values)), Math.max(...values)),
      };
    })
  );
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
