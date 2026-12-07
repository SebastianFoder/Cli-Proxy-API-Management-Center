/**
 * Records Claude and Codex quota readings every 15 minutes without a browser, with the panel's own
 * quota code, for a proxy that has no quota-history endpoint. Serves them at GET /quota-history in
 * the endpoint's format (plus each credential's plan weight); the panel falls back to it.
 *
 * Bundle: bun build scripts/quota-recorder.ts --target=bun --outfile dist/quota-recorder.js
 * Env: CPA_API_BASE (default http://127.0.0.1:8317), MANAGEMENT_KEY_FILE, HISTORY_FILE,
 *      PORT (default 8318).
 */
import './browser-shim';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { TFunction } from 'i18next';
import { CLAUDE_CONFIG } from '@/features/quota/providers/claude/data';
import { CODEX_CONFIG } from '@/features/quota/providers/codex/data';
import {
  EMPTY_QUOTA_HISTORY,
  SAMPLE_INTERVAL_MS,
  mergeQuotaReadings,
  quotaReading,
  type QuotaHistory,
  type QuotaReading,
} from '@/features/quota/quotaHistory';
import { authFilesApi } from '@/services/api/authFiles';
import { apiClient } from '@/services/api/client';
import { parseServerQuotaHistory } from '@/services/api/quotaHistory';
import type { AuthFileItem } from '@/types';
import { normalizeAuthIndex } from '@/utils/authIndex';
import { getQuotaCacheKey } from '@/utils/quota/identity';

const apiBase = process.env.CPA_API_BASE || 'http://127.0.0.1:8317';
const keyFile = process.env.MANAGEMENT_KEY_FILE || 'management-key.txt';
const historyFile = process.env.HISTORY_FILE || 'quota-history.json';
const port = Number(process.env.PORT || 8318);
const PROVIDERS = [CLAUDE_CONFIG, CODEX_CONFIG] as const;
// Error texts only reach the log, so the translation keys are enough.
const t = ((key: string) => key) as unknown as TFunction;

/** The quota-history endpoint's format: series keyed by auth index, snake_case samples. */
function toResponse(history: QuotaHistory) {
  return {
    enabled: true,
    tracked: Object.keys(history),
    history: Object.fromEntries(
      Object.entries(history).map(([index, series]) => [
        index,
        {
          provider: series.provider,
          period_hours: series.periodHours,
          weight: series.weight,
          samples: series.samples.map(([at_ms, remaining, reset_at_ms]) => ({
            at_ms,
            remaining,
            reset_at_ms,
          })),
        },
      ])
    ),
  };
}

let history: QuotaHistory = EMPTY_QUOTA_HISTORY;
try {
  if (existsSync(historyFile)) {
    history = parseServerQuotaHistory(JSON.parse(readFileSync(historyFile, 'utf8'))).history;
  }
} catch (error) {
  console.error('ignoring unreadable history file:', (error as Error).message);
}

function save() {
  writeFileSync(`${historyFile}.tmp`, JSON.stringify(toResponse(history)));
  renameSync(`${historyFile}.tmp`, historyFile);
}

async function sample() {
  apiClient.setConfig({ apiBase, managementKey: readFileSync(keyFile, 'utf8').trim() });
  const { files } = (await authFilesApi.list()) as { files: AuthFileItem[] };
  const readings: QuotaReading[] = [];
  for (const config of PROVIDERS) {
    for (const file of files.filter(config.filterFn)) {
      const index = normalizeAuthIndex(file.authIndex ?? file.auth_index);
      if (!index) continue;
      try {
        const data = await config.fetchQuota(file, t);
        const state = config.buildSuccessState(data as never);
        const reading = quotaReading(config.type, getQuotaCacheKey(file), state, Date.now());
        if (reading) readings.push({ ...reading, id: index });
      } catch (error) {
        console.error(new Date().toISOString(), config.type, file.name, (error as Error).message);
      }
    }
  }
  history = mergeQuotaReadings(history, readings, Date.now());
  save();
  console.log(new Date().toISOString(), `recorded ${readings.length} readings`);
}

async function loop() {
  try {
    await sample();
  } catch (error) {
    console.error(new Date().toISOString(), 'sample failed:', (error as Error).message);
  }
  setTimeout(loop, SAMPLE_INTERVAL_MS);
}

Bun.serve({
  port,
  fetch(request) {
    if (new URL(request.url).pathname !== '/quota-history') {
      return new Response(null, { status: 404 });
    }
    return Response.json(toResponse(history), {
      headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' },
    });
  },
});
console.log(`quota recorder on :${port}, sampling ${apiBase} every ${SAMPLE_INTERVAL_MS / 60000} min`);
void loop();
