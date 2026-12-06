import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Select } from '@/components/ui/Select';
import { IconRefreshCw } from '@/components/ui/icons';
import { apiClient } from '@/services/api/client';
import { fetchModelUsage, type ModelUsageSnapshot } from '@/services/api/modelUsage';
import { isRecord } from '@/utils/helpers';
import { summarizeModelUsage, type ModelUsageSort } from '../modelUsage';
import styles from './ModelUsageSection.module.scss';

const EMPTY_ROWS: ModelUsageSnapshot['rows'] = [];
const UNAVAILABLE = '—';

type UsageResult = {
  revision: number;
  refresh: number;
  state: ModelUsageSnapshot | 'unsupported' | 'error';
};

export function ModelUsageSection() {
  const { t, i18n } = useTranslation();
  const [sortBy, setSortBy] = useState<ModelUsageSort>('totalTokens');
  const [byEffort, setByEffort] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<UsageResult>();
  const revision = apiClient.getConnectionRevision();
  const state = result?.revision === revision ? result.state : undefined;
  const loading = result?.revision !== revision || result.refresh !== refresh;
  const snapshot = typeof state === 'object' ? state : undefined;
  const rows = snapshot?.rows ?? EMPTY_ROWS;
  const { totals, ranking, firstRecordedAt } = useMemo(
    () => summarizeModelUsage(rows, byEffort, sortBy),
    [rows, byEffort, sortBy]
  );
  const number = new Intl.NumberFormat(i18n.language);
  const usd = new Intl.NumberFormat(i18n.language, {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 8,
  });
  const cost = (value: number, priced: number) => {
    if (!priced) return UNAVAILABLE;
    return value > 0 && value < 0.00000001 ? `< ${usd.format(0.00000001)}` : usd.format(value);
  };

  useEffect(() => {
    const controller = new AbortController();
    const isCurrent = () =>
      !controller.signal.aborted && apiClient.getConnectionRevision() === revision;

    void fetchModelUsage(controller.signal).then(
      (data) => {
        if (isCurrent()) setResult({ revision, refresh, state: data });
      },
      (error: unknown) => {
        if (isCurrent()) {
          setResult({
            revision,
            refresh,
            state: isRecord(error) && error.status === 404 ? 'unsupported' : 'error',
          });
        }
      }
    );
    return () => controller.abort();
  }, [revision, refresh]);

  if (state === 'unsupported') return null;

  return (
    <section aria-labelledby="model-usage-heading">
      <Card
        title={<h2 id="model-usage-heading">{t('model_usage.title')}</h2>}
        className={styles.card}
        extra={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setRefresh((value) => value + 1)}
            disabled={loading}
          >
            <IconRefreshCw size={14} aria-hidden="true" />
            {t('common.refresh')}
          </Button>
        }
      >
        {loading && !snapshot && <p role="status">{t('common.loading')}</p>}
        {state === 'error' && !loading && <p role="alert">{t('model_usage.error')}</p>}
        {snapshot && !snapshot.enabled && <p role="status">{t('model_usage.paused')}</p>}
        {snapshot?.enabled && rows.length === 0 && <p role="status">{t('model_usage.empty')}</p>}
        {ranking.length > 0 && (
          <>
            <dl className={styles.summary}>
              <div>
                <dt>{t('model_usage.requests')}</dt>
                <dd>{number.format(totals.requests)}</dd>
              </div>
              <div>
                <dt>{t('model_usage.tokens')}</dt>
                <dd>{number.format(totals.totalTokens)}</dd>
              </div>
              <div>
                <dt>{t('model_usage.cost')}</dt>
                <dd>{cost(totals.estimatedUsd, totals.pricedRequests)}</dd>
              </div>
            </dl>
            <div className={styles.toolbar}>
              <div>
                <span id="model-usage-group">{t('model_usage.group')}</span>
                <Select
                  ariaLabelledBy="model-usage-group"
                  fullWidth={false}
                  dropdownMinWidth={190}
                  size="sm"
                  value={byEffort ? 'effort' : 'model'}
                  onChange={(value) => setByEffort(value === 'effort')}
                  options={[
                    { value: 'model', label: t('model_usage.model') },
                    { value: 'effort', label: t('model_usage.model_and_effort') },
                  ]}
                />
              </div>
              <div>
                <span id="model-usage-sort">{t('model_usage.sort')}</span>
                <Select
                  ariaLabelledBy="model-usage-sort"
                  fullWidth={false}
                  dropdownMinWidth={160}
                  size="sm"
                  value={sortBy}
                  onChange={(value) => setSortBy(value as ModelUsageSort)}
                  options={[
                    { value: 'totalTokens', label: t('model_usage.tokens') },
                    { value: 'requests', label: t('model_usage.requests') },
                    { value: 'estimatedUsd', label: t('model_usage.cost') },
                  ]}
                />
              </div>
              {Number.isFinite(firstRecordedAt) && (
                <span className={styles.since}>
                  {t('model_usage.since', {
                    date: new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }).format(
                      firstRecordedAt
                    ),
                  })}
                </span>
              )}
            </div>
            <div
              className={styles.tableFrame}
              tabIndex={0}
              role="region"
              aria-label={t('model_usage.title')}
            >
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">{t('model_usage.model')}</th>
                    {byEffort && <th scope="col">{t('model_usage.effort')}</th>}
                    <th scope="col">{t('model_usage.requests')}</th>
                    <th scope="col">{t('model_usage.input')}</th>
                    <th scope="col">{t('model_usage.cached_input')}</th>
                    <th scope="col">{t('model_usage.output')}</th>
                    <th scope="col">{t('model_usage.reasoning')}</th>
                    <th scope="col">{t('model_usage.tokens')}</th>
                    <th scope="col">{t('model_usage.cost')}</th>
                  </tr>
                </thead>
                <tbody>
                  {ranking.map((row) => (
                    <tr key={row.key}>
                      <th scope="row">
                        {row.model}
                        {row.provider && <small>{row.provider}</small>}
                      </th>
                      {byEffort && <td>{row.effort || t('model_usage.unspecified')}</td>}
                      <td>{number.format(row.requests)}</td>
                      <td>{number.format(row.inputTokens)}</td>
                      <td>{number.format(row.cachedInputTokens)}</td>
                      <td>{number.format(row.outputTokens)}</td>
                      <td>{number.format(row.reasoningTokens)}</td>
                      <td>{number.format(row.totalTokens)}</td>
                      <td>
                        {cost(row.estimatedUsd, row.pricedRequests)}
                        {row.unpricedRequests > 0 && (
                          <small>
                            {t('model_usage.unpriced', {
                              requests: number.format(row.unpricedRequests),
                            })}
                          </small>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className={styles.note}>{t('model_usage.estimate_note')}</p>
          </>
        )}
      </Card>
    </section>
  );
}
