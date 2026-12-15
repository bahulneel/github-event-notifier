import type { RegisteredSubscriptionRecord } from "../types.js";
import type { SubscriptionStore } from "./store.js";

const DEFAULT_CACHE_TTL_MS = 45_000;

export type CachedSubscriptionLoader = {
  loadAll(): Promise<RegisteredSubscriptionRecord[]>;
  invalidate(): void;
};

export function createSubscriptionCache(
  store: SubscriptionStore,
  ttlMs: number = DEFAULT_CACHE_TTL_MS,
): CachedSubscriptionLoader {
  let cached: RegisteredSubscriptionRecord[] | undefined;
  let cachedAt = 0;

  return {
    async loadAll() {
      const now = Date.now();
      if (cached && now - cachedAt < ttlMs) {
        return cached;
      }
      cached = await store.listAll();
      cachedAt = now;
      return cached;
    },
    invalidate() {
      cached = undefined;
      cachedAt = 0;
    },
  };
}