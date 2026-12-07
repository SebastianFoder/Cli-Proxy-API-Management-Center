import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from 'react';
import { useTranslation } from 'react-i18next';
import { ProviderArtwork } from '@/components/common/ProviderArtwork';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { getAuthFileIcon, getTypeColor, getTypeLabel } from '@/features/authFiles/constants';
import { useNow } from '@/hooks/useNow';
import type { ResolvedTheme } from '@/types';
import { normalizeAuthIndex } from '@/utils/authIndex';
import { getQuotaCacheKey, getQuotaDisplayName } from '@/utils/quota/identity';
import { DAY_MS, MINUTE_MS } from '@/utils/time/durations';
import type { QuotaTabId } from '../constants';
import { useServerQuotaHistory } from '../hooks/useServerQuotaHistory';
import { filterEntriesByTab, type QuotaFileEntry } from '../logic';
import {
  EMPTY_QUOTA_HISTORY,
  QUOTA_HISTORY_MS,
  combineQuotaSeries,
  getQuotaHistory,
  quotaHistoryId,
  quotaSampleDue,
  subscribeQuotaHistory,
  type QuotaSeries,
} from '../quotaHistory';
import { quotaTrend, type BurnWindow } from '../quotaForecast';
import { useTrendExclusions } from '../trendExclusions';
import { QuotaTrendChart } from './QuotaTrendChart';
import styles from './QuotaTrends.module.scss';

type Props = {
  apiBase: string;
  entries: QuotaFileEntry[];
  tab: QuotaTabId;
  theme: ResolvedTheme;
  sampling: boolean;
  onSample: (targets: QuotaFileEntry[]) => void;
};

const emptyHistory = () => EMPTY_QUOTA_HISTORY;
const MAX_SAMPLES_AGE_HOURS = [1, 3, 6] as const;

/** "1 × 20x · 2 × 5x": how many credentials of each plan size the overall figure weighs. */
function planMix(series: QuotaSeries[], format: Intl.NumberFormat) {
  const counts = new Map<number, number>();
  series.forEach(({ weight = 1 }) => counts.set(weight, (counts.get(weight) ?? 0) + 1));
  return [...counts.entries()]
    .sort(([a], [b]) => b - a)
    .map(([weight, count]) => `${format.format(count)} × ${format.format(weight)}x`)
    .join(' · ');
}

const credentialIndex = ({ file }: QuotaFileEntry) =>
  normalizeAuthIndex(file.authIndex ?? file.auth_index) ?? '';

export function QuotaTrends({ apiBase, entries, tab, theme, sampling, onSample }: Props) {
  const { t, i18n } = useTranslation();
  const [mode, setMode] = useState<'remaining' | 'drain'>('remaining');
  const [lookback, setLookback] = useState<BurnWindow>(6);
  const [multiplier, setMultiplier] = useState('1');
  const snapshot = useCallback(() => getQuotaHistory(apiBase), [apiBase]);
  const history = useSyncExternalStore(subscribeQuotaHistory, snapshot, emptyHistory);
  const server = useServerQuotaHistory(apiBase);
  const viewEntries = useMemo(() => filterEntriesByTab(entries, tab), [entries, tab]);
  const exclusions = useTrendExclusions(apiBase);
  const excludedNames = viewEntries
    .filter(({ type, file }) => exclusions.has(quotaHistoryId(type, getQuotaCacheKey(file))))
    .map(({ file }) => getQuotaDisplayName(file));
  const lastAttempts = useRef(new Map<string, number>());
  const now = useNow();
  const groups = useMemo(() => {
    const result = new Map<string, QuotaSeries[]>();
    viewEntries.forEach((entry) => {
      const { type, file } = entry;
      const id = quotaHistoryId(type, getQuotaCacheKey(file));
      if (exclusions.has(id)) return;
      const local = history[id];
      const persisted = server?.history[credentialIndex(entry)];
      const series = combineQuotaSeries(
        local,
        persisted?.provider === type ? persisted : undefined
      );
      const last = series?.samples[series.samples.length - 1];
      if (!last || !series || last[0] < now - QUOTA_HISTORY_MS) return;
      const key = `${series.provider}:${series.periodHours}`;
      const group = result.get(key);
      if (group) group.push(series);
      else result.set(key, [series]);
    });
    return [...result.entries()];
  }, [exclusions, history, now, server, viewEntries]);

  useEffect(() => {
    if (!server || sampling || !entries.length) return;
    const tracked = new Set(server.tracked);
    const sampleDueCredentials = () => {
      if (document.visibilityState !== 'visible') return;
      const at = Date.now();
      const current = getQuotaHistory(apiBase);
      const due = entries.filter((entry) => {
        const serverTracked = tracked.has(credentialIndex(entry));
        const id = quotaHistoryId(entry.type, getQuotaCacheKey(entry.file));
        const local = current[id];
        const points = local?.samples;
        // Server readings supply quota values. Refresh the browser's plan metadata daily.
        const last =
          serverTracked && local?.weight === undefined
            ? undefined
            : points?.[points.length - 1]?.[0];
        if (
          !quotaSampleDue(
            at,
            last,
            lastAttempts.current.get(id),
            serverTracked ? DAY_MS : undefined
          )
        ) {
          return false;
        }
        lastAttempts.current.set(id, at);
        return true;
      });
      if (due.length) onSample(due);
    };
    sampleDueCredentials();
    const timer = window.setInterval(sampleDueCredentials, MINUTE_MS);
    document.addEventListener('visibilitychange', sampleDueCredentials);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', sampleDueCredentials);
    };
  }, [apiBase, entries, onSample, sampling, server]);

  const format = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
  const viewDrain = mode === 'drain';
  return (
    <section className={styles.section} aria-labelledby="quota-trends-heading">
      <header className={styles.header}>
        <h2 id="quota-trends-heading">{t('quota_trends.title')}</h2>
        <div className={styles.controls}>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => onSample(viewEntries)}
            disabled={sampling || !viewEntries.length}
          >
            {t(sampling && viewEntries.length ? 'common.loading' : 'quota_trends.sample')}
          </Button>
        </div>
      </header>
      {groups.length > 0 && (
        <div className={styles.toolbar}>
          <div className={styles.segments} role="group" aria-label={t('quota_trends.title')}>
            {(['remaining', 'drain'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                onClick={() => setMode(value)}
              >
                {t(`quota_trends.${value}`)}
              </button>
            ))}
          </div>
          <div className={styles.control}>
            <span id="quota-trends-window">{t('quota_trends.burn_window')}</span>
            <div className={styles.segments} role="group" aria-labelledby="quota-trends-window">
              {MAX_SAMPLES_AGE_HOURS.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={lookback === value}
                  onClick={() => setLookback(value)}
                >
                  {t('quota_trends.hours_short', { value })}
                </button>
              ))}
            </div>
          </div>
          <div className={styles.control}>
            <span id="quota-trends-future">{t('quota_trends.future')}</span>
            <Select
              ariaLabelledBy="quota-trends-future"
              fullWidth={false}
              dropdownMinWidth={150}
              size="sm"
              value={multiplier}
              onChange={setMultiplier}
              options={[
                { value: '1', label: t('quota_trends.same_rate') },
                ...[0.5, 1.5, 2].map((rate) => ({
                  value: String(rate),
                  label: `${format.format(rate)}×`,
                })),
              ]}
            />
          </div>
        </div>
      )}
      {!groups.length && (
        <p className={styles.empty} role="status">
          {t(viewEntries.length ? 'quota_trends.no_readings' : 'quota_trends.no_credentials')}
        </p>
      )}
      {groups.map(([id, series]) => {
        const { provider, periodHours } = series[0];
        const model = quotaTrend(series, now, lookback, Number(multiplier));
        const color = getTypeColor(provider, theme).text;
        const label = getTypeLabel(t, provider);
        const observed = viewDrain ? model.drainHistory : model.remainingHistory;
        const projected = viewDrain
          ? model.rate === null
            ? []
            : [
                { at: model.observedAt, value: model.rate * Number(multiplier) },
                { at: model.end, value: model.rate * Number(multiplier) },
              ]
          : model.projection;
        const maxRate = Math.max(
          1,
          ...[...observed, ...projected].map((point) => point.value ?? 0)
        );
        const ceiling = viewDrain ? Math.ceil(maxRate) : model.capacity;
        return (
          <article
            key={id}
            className={styles.card}
            style={{ '--quota-trend-color': color } as CSSProperties}
          >
            <header className={styles.cardHeader}>
              <div className={styles.provider}>
                <ProviderArtwork
                  provider={provider}
                  src={getAuthFileIcon(provider, theme)}
                  className={styles.icon}
                >
                  <span>{label.slice(0, 1)}</span>
                </ProviderArtwork>
                <h3>{label}</h3>
                <span>
                  {t('quota_trends.credentials', { value: format.format(series.length) })}
                </span>
                {periodHours !== null && (
                  <span>
                    {periodHours % 24 === 0
                      ? t('quota_trends.days_window', { value: format.format(periodHours / 24) })
                      : t('quota_trends.hours_window', { value: format.format(periodHours) })}
                  </span>
                )}
              </div>
              <div className={styles.legend}>
                <span>{t('quota_trends.observed')}</span>
                {projected.length > 0 && <span>{t('quota_trends.predicted')}</span>}
              </div>
            </header>
            <div className={styles.metric}>
              {viewDrain ? (
                <strong>
                  {model.rate === null
                    ? '—'
                    : t('quota_trends.rate_unit', { value: format.format(model.rate) })}
                </strong>
              ) : (
                <>
                  <strong>{format.format(model.current)}%</strong>
                  <span>{t('quota_trends.overall_left')}</span>
                  <span>{planMix(series, format)}</span>
                </>
              )}
            </div>
            {model.rate === null && <p className={styles.note}>{t('quota_trends.insufficient')}</p>}
            <QuotaTrendChart
              history={observed}
              projection={projected}
              start={model.start}
              end={
                viewDrain && !projected.length
                  ? model.observedAt + (model.end - model.observedAt) / 8
                  : model.end
              }
              observedAt={model.observedAt}
              ceiling={ceiling}
              emptyAt={viewDrain ? null : model.firstEmptyAt}
              drain={viewDrain}
            />
          </article>
        );
      })}
      <p className={styles.note}>
        {t(server?.enabled ? 'quota_trends.server_tracking_note' : 'quota_trends.tracking_note')}
        {groups.length > 0 && ` ${t('quota_trends.forecast_note')}`}
        {excludedNames.length > 0 &&
          ` ${t('quota_trends.excluded_note', { names: excludedNames.join(', ') })}`}
      </p>
    </section>
  );
}
