import { useCallback, useSyncExternalStore } from 'react';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { optionalLocalStorage } from '@/services/storage/optionalLocalStorage';

/**
 * Credentials left out of the quota trends (overall % left and projection), per proxy.
 * Ids are quotaHistoryId values. Stored in this browser only; recording is unchanged.
 */
const STORAGE_PREFIX = 'quota-trend-excluded.v1:';
const NONE: ReadonlySet<string> = new Set();

const storageKey = (apiBase: string) =>
  STORAGE_PREFIX + bytesToHex(sha256(utf8ToBytes(apiBase)).slice(0, 16));

const cache = new Map<string, ReadonlySet<string>>();
const listeners = new Set<() => void>();

export function subscribeTrendExclusions(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function read(apiBase: string): ReadonlySet<string> {
  try {
    const parsed: unknown = JSON.parse(optionalLocalStorage.getItem(storageKey(apiBase)) ?? '[]');
    return Array.isArray(parsed)
      ? new Set(parsed.filter((id): id is string => typeof id === 'string'))
      : NONE;
  } catch {
    return NONE;
  }
}

export function getTrendExclusions(apiBase: string): ReadonlySet<string> {
  if (!apiBase) return NONE;
  let ids = cache.get(apiBase);
  if (!ids) {
    ids = read(apiBase);
    cache.set(apiBase, ids);
  }
  return ids;
}

export function setTrendExcluded(apiBase: string, id: string, excluded: boolean) {
  if (!apiBase) return;
  const next = new Set(getTrendExclusions(apiBase));
  if (excluded) next.add(id);
  else next.delete(id);
  cache.set(apiBase, next);
  try {
    optionalLocalStorage.setItem(storageKey(apiBase), JSON.stringify([...next]));
  } catch {
    // Quota full: the choice still holds for this session.
  }
  listeners.forEach((listener) => listener());
}

export function useTrendExclusions(apiBase: string) {
  const snapshot = useCallback(() => getTrendExclusions(apiBase), [apiBase]);
  return useSyncExternalStore(subscribeTrendExclusions, snapshot, () => NONE);
}
