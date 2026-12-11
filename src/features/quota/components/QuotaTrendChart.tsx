import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { DAY_MS } from '@/utils/time/durations';
import type { TrendPoint } from '../quotaForecast';
import { curveThrough, smoothRun, trendRuns } from '../trendCurve';
import styles from './QuotaTrends.module.scss';

type Props = {
  history: TrendPoint[];
  projection: TrendPoint[];
  start: number;
  end: number;
  observedAt: number;
  ceiling: number;
  emptyAt: number | null;
  drain: boolean;
};

function lineFor(
  points: TrendPoint[],
  xFor: (at: number) => number,
  yFor: (value: number) => number
) {
  let drawing = false;
  return points
    .map(({ at, value }) => {
      if (value === null) {
        drawing = false;
        return '';
      }
      const point = `${drawing ? 'L' : 'M'}${xFor(at)} ${yFor(value)}`;
      drawing = true;
      return point;
    })
    .join(' ');
}

export function QuotaTrendChart({
  history,
  projection,
  start,
  end,
  observedAt,
  ceiling,
  emptyAt,
  drain,
}: Props) {
  const { t, i18n } = useTranslation();
  const chartRef = useRef<HTMLDivElement>(null);
  const gradient = useId();
  const [width, setWidth] = useState(720);
  const [selected, setSelected] = useState<number | null>(null);
  useEffect(() => {
    if (!chartRef.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.max(250, Math.floor(entry.contentRect.width)));
    });
    observer.observe(chartRef.current);
    return () => observer.disconnect();
  }, []);

  const height = width < 500 ? 240 : 285;
  const left = drain ? 62 : 54;
  const right = width - 18;
  const top = 27;
  const bottom = height - 31;
  const x = (at: number) => left + ((at - start) / (end - start)) * (right - left);
  const y = (value: number) => bottom - (value / ceiling) * (bottom - top);
  const measured = history.filter((point) => point.value !== null);
  const plotted = [...measured, ...projection];
  const latest = measured[measured.length - 1];
  const active = selected === null ? undefined : plotted[Math.min(selected, plotted.length - 1)];
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
  const absolute = new Intl.DateTimeFormat(i18n.language, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  const tickTime = new Intl.DateTimeFormat(
    i18n.language,
    end - start > 2 * DAY_MS ? { month: 'short', day: 'numeric' } : { hour: 'numeric' }
  );
  const formatValue = (value: number) =>
    drain
      ? t('quota_trends.rate_unit', { value: number.format(value) })
      : `${number.format(value)}%`;
  // Smooth over about 1/60 of the visible span (close to 3 hours on a week) on each side.
  // Memoised, because hovering re-renders the chart on every pointer move.
  const smoothed = useMemo(
    () => trendRuns(history).map((run) => smoothRun(run, (end - start) / 60, !drain)),
    [history, start, end, drain]
  );
  const runs = smoothed.map((run) => run.map(({ at, value }) => ({ x: x(at), y: y(value) })));
  const historicalLine = runs.map((run) => curveThrough(run)).join(' ');
  const area = runs
    .map(
      (run) =>
        `M${run[0].x} ${bottom} ${curveThrough(run, 'L')} L${run[run.length - 1].x} ${bottom}Z`
    )
    .join(' ');

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    if (!plotted.length) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / rect.width) * width;
    const at = start + ((px - left) / (right - left)) * (end - start);
    let nearest = 0;
    plotted.forEach((point, index) => {
      if (Math.abs(point.at - at) <= Math.abs(plotted[nearest].at - at)) nearest = index;
    });
    setSelected(nearest);
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || !plotted.length) return;
    event.preventDefault();
    const delta = event.key === 'ArrowLeft' ? -1 : 1;
    setSelected((value) =>
      value === null
        ? delta > 0
          ? 0
          : plotted.length - 1
        : Math.min(plotted.length - 1, Math.max(0, value + delta))
    );
  };
  const tickCount = width < 500 ? 4 : 8;
  const ticks = Array.from(
    { length: tickCount + 1 },
    (_, index) => start + ((end - start) * index) / tickCount
  );

  return (
    <div
      ref={chartRef}
      className={styles.chart}
      tabIndex={0}
      role="group"
      aria-label={t('quota_trends.chart_access')}
      onKeyDown={onKey}
      onBlur={() => setSelected(null)}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={t(drain ? 'quota_trends.drain' : 'quota_trends.remaining')}
        onPointerMove={onMove}
        onPointerLeave={() => setSelected(null)}
      >
        <defs>
          <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity=".25" />
            <stop offset="100%" stopColor="currentColor" stopOpacity=".015" />
          </linearGradient>
        </defs>
        {ticks.map((at, index) => (
          <g key={at}>
            <line className={styles.grid} x1={x(at)} x2={x(at)} y1={top} y2={bottom} />
            {index !== 0 && index !== tickCount && Math.abs(x(at) - x(observedAt)) > 21 && (
              <text className={styles.axis} x={x(at)} y={bottom + 21} textAnchor="middle">
                {tickTime.format(at)}
              </text>
            )}
          </g>
        ))}
        {[0, ceiling / 2, ceiling].map((value) => (
          <g key={value}>
            <line className={styles.grid} x1={left} x2={right} y1={y(value)} y2={y(value)} />
            <text className={styles.axis} x={left - 7} y={y(value)} textAnchor="end" dy=".35em">
              {drain ? number.format(value) : formatValue(value)}
            </text>
          </g>
        ))}
        <path className={styles.area} d={area} fill={`url(#${gradient})`} />
        <path className={styles.line} d={historicalLine} />
        <path className={styles.projection} d={lineFor(projection, x, y)} />
        <line
          className={styles.reference}
          x1={x(observedAt)}
          x2={x(observedAt)}
          y1={top - 6}
          y2={bottom}
        />
        <text className={styles.axis} x={x(observedAt)} y={top - 12} textAnchor="middle">
          {t('quota_trends.latest')}
        </text>
        {latest?.value != null && (
          <circle className={styles.head} cx={x(latest.at)} cy={y(latest.value)} r="4.25" />
        )}
        {emptyAt !== null && emptyAt > observedAt && (
          <circle className={styles.emptyMark} cx={x(emptyAt)} cy={bottom} r="5" />
        )}
        {active?.value != null && (
          <g>
            <line
              className={styles.cursor}
              x1={x(active.at)}
              x2={x(active.at)}
              y1={top}
              y2={bottom}
            />
            <circle className={styles.head} cx={x(active.at)} cy={y(active.value)} r="4.25" />
          </g>
        )}
      </svg>
      <div className={styles.chartReadout}>
        {active?.value != null ? (
          <output>
            {absolute.format(active.at)} · {formatValue(active.value)}
          </output>
        ) : emptyAt !== null && emptyAt > observedAt ? (
          <span>{t('quota_trends.empty_at', { time: absolute.format(emptyAt) })}</span>
        ) : (
          <span>{t('quota_trends.last_reading', { time: absolute.format(observedAt) })}</span>
        )}
      </div>
    </div>
  );
}
