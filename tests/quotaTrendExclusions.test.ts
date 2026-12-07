import { afterAll, beforeAll, expect, test } from 'bun:test';
import {
  getTrendExclusions,
  setTrendExcluded,
  subscribeTrendExclusions,
} from '@/features/quota/trendExclusions';

const store = new Map<string, string>();
const original = globalThis.localStorage;

beforeAll(() => {
  globalThis.localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  } as Storage;
});

afterAll(() => {
  globalThis.localStorage = original;
});

test('excludes a credential for one proxy only, saves it, and can include it again', () => {
  let changes = 0;
  const unsubscribe = subscribeTrendExclusions(() => changes++);

  setTrendExcluded('http://proxy-a', 'support', true);
  expect([...getTrendExclusions('http://proxy-a')]).toEqual(['support']);
  expect(getTrendExclusions('http://proxy-b').size).toBe(0);
  expect([...store.values()]).toEqual(['["support"]']);

  setTrendExcluded('http://proxy-a', 'support', false);
  expect(getTrendExclusions('http://proxy-a').size).toBe(0);
  expect(changes).toBe(2);
  unsubscribe();
});

