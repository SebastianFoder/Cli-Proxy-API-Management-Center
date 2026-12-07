import { useEffect, useState } from 'react';
import { apiClient } from '@/services/api/client';
import {
  fetchQuotaHistory,
  fetchRecorderQuotaHistory,
  type ServerQuotaHistory,
} from '@/services/api/quotaHistory';
import { MINUTE_MS } from '@/utils/time/durations';
import { EMPTY_QUOTA_HISTORY } from '../quotaHistory';

const BROWSER_ONLY: ServerQuotaHistory = {
  enabled: false,
  history: EMPTY_QUOTA_HISTORY,
  tracked: [],
};

export function useServerQuotaHistory(apiBase: string) {
  const [result, setResult] = useState<{ apiBase: string; snapshot: ServerQuotaHistory }>();

  useEffect(() => {
    if (!apiBase) return;
    const controller = new AbortController();
    const revision = apiClient.getConnectionRevision();
    const isCurrent = () =>
      !controller.signal.aborted && apiClient.getConnectionRevision() === revision;
    let loading = false;
    const load = async () => {
      if (loading || document.visibilityState !== 'visible') return;
      loading = true;
      try {
        // A proxy without the endpoint can have the standalone recorder next to it instead.
        const snapshot = await fetchQuotaHistory(controller.signal).catch(() =>
          fetchRecorderQuotaHistory(apiBase, controller.signal)
        );
        if (isCurrent()) setResult({ apiBase, snapshot });
      } catch {
        // Keep the last server snapshot through transient failures. An older
        // backend still gets automatic browser sampling.
        if (isCurrent()) {
          setResult((previous) =>
            previous?.apiBase === apiBase ? previous : { apiBase, snapshot: BROWSER_ONLY }
          );
        }
      } finally {
        loading = false;
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), MINUTE_MS);
    const onVisibilityChange = () => void load();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [apiBase]);

  return result?.apiBase === apiBase ? result.snapshot : undefined;
}
