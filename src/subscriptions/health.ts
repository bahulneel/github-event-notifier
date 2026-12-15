import type { ForwardAttemptResult } from "../forward.js";
import { parseRetryAfterSeconds } from "../forward.js";
import type {
  ForwardHealthCategory,
  RegisteredSubscriptionRecord,
  StreakWorstCategory,
  SubscriptionDeliveryHealthConfig,
  SubscriptionsConfig,
} from "../types.js";
import type { SubscriptionStore } from "./store.js";

export const DEFAULT_ENDPOINT_MAX_CONSECUTIVE = 3;
export const DEFAULT_REJECTED_MAX_CONSECUTIVE = 3;
export const DEFAULT_TRANSIENT_MAX_CONSECUTIVE = 10;
export const DEFAULT_TRANSIENT_MIN_FAILURE_SPAN_SECONDS = 86_400;
export const DEFAULT_MAX_RETRY_AFTER_SECONDS = 3600;

const ENDPOINT_STATUSES = new Set([301, 308, 401, 403, 404, 405]);
const REJECTED_STATUSES = new Set([400, 413, 415, 422]);
const THROTTLED_STATUSES = new Set([408, 429]);
const COUNTABLE_CATEGORIES = new Set<StreakWorstCategory>([
  "endpoint",
  "rejected",
  "transient",
]);

export type DeliveryHealthSettings = Required<
  Pick<
    SubscriptionDeliveryHealthConfig,
    | "endpointMaxConsecutiveFailures"
    | "rejectedMaxConsecutiveFailures"
    | "transientMaxConsecutiveFailures"
    | "transientMinFailureSpanSeconds"
    | "maxRetryAfterSeconds"
  >
>;

export function deliveryHealthSettings(
  subscriptions: SubscriptionsConfig,
): DeliveryHealthSettings {
  const h = subscriptions.deliveryHealth;
  return {
    endpointMaxConsecutiveFailures:
      h?.endpointMaxConsecutiveFailures ?? DEFAULT_ENDPOINT_MAX_CONSECUTIVE,
    rejectedMaxConsecutiveFailures:
      h?.rejectedMaxConsecutiveFailures ?? DEFAULT_REJECTED_MAX_CONSECUTIVE,
    transientMaxConsecutiveFailures:
      h?.transientMaxConsecutiveFailures ?? DEFAULT_TRANSIENT_MAX_CONSECUTIVE,
    transientMinFailureSpanSeconds:
      h?.transientMinFailureSpanSeconds ??
      DEFAULT_TRANSIENT_MIN_FAILURE_SPAN_SECONDS,
    maxRetryAfterSeconds:
      h?.maxRetryAfterSeconds ?? DEFAULT_MAX_RETRY_AFTER_SECONDS,
  };
}

export function freshHealthState(): Pick<
  RegisteredSubscriptionRecord,
  | "status"
  | "consecutiveFailures"
  | "streakWorstCategory"
  | "firstFailureAt"
  | "lastFailureAt"
  | "lastSuccessAt"
  | "retryAfterUntil"
  | "lastStatus"
  | "lastCategory"
  | "lastActionTaken"
  | "disabledReason"
> {
  return {
    status: "active",
    consecutiveFailures: 0,
    streakWorstCategory: undefined,
    firstFailureAt: undefined,
    lastFailureAt: undefined,
    lastSuccessAt: undefined,
    retryAfterUntil: undefined,
    lastStatus: undefined,
    lastCategory: undefined,
    lastActionTaken: undefined,
    disabledReason: undefined,
  };
}

export function registeredLabelFromRuleName(ruleName: string): string | null {
  const prefix = "registered:";
  if (!ruleName.startsWith(prefix)) {
    return null;
  }
  return ruleName.slice(prefix.length);
}

export function classifyForwardResult(
  result: ForwardAttemptResult,
): ForwardHealthCategory {
  if (result.kind === "success") {
    return "success";
  }
  if (result.kind === "network_error") {
    return "transient";
  }
  const status = result.status;
  if (status === 410) {
    return "gone";
  }
  if (ENDPOINT_STATUSES.has(status)) {
    return "endpoint";
  }
  if (THROTTLED_STATUSES.has(status)) {
    return "throttled";
  }
  if (REJECTED_STATUSES.has(status)) {
    return "rejected";
  }
  if (status >= 400 && status < 500) {
    return "rejected";
  }
  if (status >= 300 && status < 400) {
    return "transient";
  }
  if (status >= 500) {
    return "transient";
  }
  return "transient";
}

export function worseStreakCategory(
  current: StreakWorstCategory | undefined,
  next: StreakWorstCategory,
): StreakWorstCategory {
  const rank: Record<StreakWorstCategory, number> = {
    endpoint: 3,
    rejected: 2,
    transient: 1,
  };
  if (!current) {
    return next;
  }
  return rank[next] >= rank[current] ? next : current;
}

function thresholdForWorst(
  worst: StreakWorstCategory,
  settings: DeliveryHealthSettings,
): number {
  switch (worst) {
    case "endpoint":
      return settings.endpointMaxConsecutiveFailures;
    case "rejected":
      return settings.rejectedMaxConsecutiveFailures;
    case "transient":
      return settings.transientMaxConsecutiveFailures;
    default: {
      const _exhaustive: never = worst;
      return _exhaustive;
    }
  }
}

export function shouldDisableAfterFailureStreak(
  record: RegisteredSubscriptionRecord,
  settings: DeliveryHealthSettings,
  now: number,
): boolean {
  const worst = record.streakWorstCategory;
  if (!worst || !COUNTABLE_CATEGORIES.has(worst)) {
    return false;
  }
  const threshold = thresholdForWorst(worst, settings);
  if (record.consecutiveFailures < threshold) {
    return false;
  }
  if (worst === "transient") {
    const first = record.firstFailureAt;
    if (first === undefined) {
      return false;
    }
    return (
      now - first >= settings.transientMinFailureSpanSeconds
    );
  }
  return true;
}

function disabledReasonFor(
  worst: StreakWorstCategory,
  count: number,
  spanSeconds?: number,
): string {
  if (worst === "transient" && spanSeconds !== undefined) {
    return `transient_failures:${count}_span_${spanSeconds}s`;
  }
  return `${worst}_failures:${count}`;
}

function lastStatusFromResult(result: ForwardAttemptResult): number | undefined {
  if (result.kind === "network_error") {
    return undefined;
  }
  return result.status;
}

export function applyForwardSuccessToRecord(
  record: RegisteredSubscriptionRecord,
  now: number,
): RegisteredSubscriptionRecord {
  return {
    ...record,
    ...freshHealthState(),
    lastSuccessAt: now,
    lastCategory: "success",
    lastActionTaken: "success_reset",
  };
}

export function applyThrottledToRecord(
  record: RegisteredSubscriptionRecord,
  result: ForwardAttemptResult & { kind: "http_error" },
  settings: DeliveryHealthSettings,
  now: number,
): RegisteredSubscriptionRecord {
  const retrySeconds = parseRetryAfterSeconds(
    result.retryAfterHeader,
    now,
    settings.maxRetryAfterSeconds,
  );
  return {
    ...record,
    retryAfterUntil: now + retrySeconds,
    lastStatus: result.status,
    lastCategory: "throttled",
    lastActionTaken: "throttled_retry_after",
  };
}

export function applyCountableFailureToRecord(
  record: RegisteredSubscriptionRecord,
  category: StreakWorstCategory,
  result: ForwardAttemptResult,
  settings: DeliveryHealthSettings,
  now: number,
): RegisteredSubscriptionRecord {
  const consecutiveFailures = record.consecutiveFailures + 1;
  const firstFailureAt = record.firstFailureAt ?? now;
  const streakWorstCategory = worseStreakCategory(
    record.streakWorstCategory,
    category,
  );
  const next: RegisteredSubscriptionRecord = {
    ...record,
    consecutiveFailures,
    firstFailureAt,
    lastFailureAt: now,
    streakWorstCategory,
    lastStatus: lastStatusFromResult(result),
    lastCategory: category,
    lastActionTaken: "failure_counted",
    retryAfterUntil: undefined,
  };
  if (shouldDisableAfterFailureStreak(next, settings, now)) {
    next.status = "disabled";
    next.lastActionTaken = "disabled";
    const span =
      next.streakWorstCategory === "transient"
        ? settings.transientMinFailureSpanSeconds
        : undefined;
    next.disabledReason = disabledReasonFor(
      streakWorstCategory,
      consecutiveFailures,
      span,
    );
  }
  return next;
}

export type RegisteredForwardHealthDeps = {
  store: SubscriptionStore;
  subscriptions: SubscriptionsConfig;
  invalidateCache: () => void;
};

export async function handleRegisteredForwardResult(
  label: string,
  result: ForwardAttemptResult,
  deps: RegisteredForwardHealthDeps,
  now = Math.floor(Date.now() / 1000),
): Promise<void> {
  const category = classifyForwardResult(result);
  if (category === "gone") {
    await deps.store.delete(label);
    deps.invalidateCache();
    return;
  }

  const item = await deps.store.get(label);
  if (!item) {
    return;
  }

  const settings = deliveryHealthSettings(deps.subscriptions);

  if (category === "success" && result.kind === "success") {
    const updated = applyForwardSuccessToRecord(item, now);
    updated.lastStatus = result.status;
    await deps.store.put(updated);
    return;
  }

  if (category === "throttled" && result.kind === "http_error") {
    await deps.store.put(applyThrottledToRecord(item, result, settings, now));
    return;
  }

  if (category === "rejected" && result.kind === "http_error") {
    console.error(
      JSON.stringify({
        subscription: label,
        deliveryHealth: "rejected",
        status: result.status,
        bodySnippet: result.bodySnippet,
      }),
    );
  }

  const countable = category as StreakWorstCategory;
  if (COUNTABLE_CATEGORIES.has(countable)) {
    await deps.store.put(
      applyCountableFailureToRecord(
        item,
        countable,
        result,
        settings,
        now,
      ),
    );
  }
}

export function isSubscriptionForwardable(
  record: RegisteredSubscriptionRecord,
  now = Math.floor(Date.now() / 1000),
): boolean {
  if (record.status !== "active") {
    return false;
  }
  if (record.retryAfterUntil !== undefined && record.retryAfterUntil > now) {
    return false;
  }
  return true;
}