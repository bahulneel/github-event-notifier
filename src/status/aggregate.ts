import {
  DEFAULT_ENDPOINT_MAX_CONSECUTIVE,
  DEFAULT_MAX_RETRY_AFTER_SECONDS,
  DEFAULT_REJECTED_MAX_CONSECUTIVE,
  DEFAULT_TRANSIENT_MAX_CONSECUTIVE,
  DEFAULT_TRANSIENT_MIN_FAILURE_SPAN_SECONDS,
  deliveryHealthSettings,
} from "../subscriptions/health.js";
import type {
  AppConfig,
  RegisteredSubscriptionRecord,
  StreakWorstCategory,
} from "../types.js";
import { getRuntimeMetrics } from "./runtime-metrics.js";

export const SERVICE_NAME = "github-event-notifier";

export type SubscriptionAggregateCounts = {
  total: number;
  active: number;
  disabled: number;
  activeByStreakWorstCategory: Record<StreakWorstCategory | "healthy", number>;
  disabledByCategory: Record<StreakWorstCategory, number>;
};

export type ComponentHealth = {
  configLoaded: boolean;
  dynamodbSubscriptionsReachable: boolean | "not_configured";
};

export type DeliveryHealthSummary = {
  endpointMaxConsecutiveFailures: number;
  rejectedMaxConsecutiveFailures: number;
  transientMaxConsecutiveFailures: number;
  transientMinFailureSpanSeconds: number;
  maxRetryAfterSeconds: number;
  forwardHostAllowlistConfigured: boolean;
};

export type GlobalStatusData = {
  service: {
    name: string;
    version: string;
    commit: string | null;
  };
  runtime: {
    uptimeSeconds: number;
    lastWebhookReceivedAt: string | null;
    lastSuccessfulDeliveryAt: string | null;
  };
  config: {
    allowlistPatterns: string[];
    staticRuleCount: number;
    subscriptionsApiEnabled: boolean;
    deliveryHealth: DeliveryHealthSummary | null;
  };
  subscriptions: SubscriptionAggregateCounts | null;
  components: ComponentHealth;
};

export function serviceVersion(): string {
  return process.env.SERVICE_VERSION?.trim() || "0.1.0";
}

export function serviceCommit(): string | null {
  const v =
    process.env.GIT_COMMIT?.trim() ||
    process.env.SOURCE_COMMIT?.trim() ||
    "";
  return v.length > 0 ? v : null;
}

function isoOrNull(ms: number | undefined): string | null {
  if (ms === undefined) {
    return null;
  }
  return new Date(ms).toISOString();
}

export function aggregateSubscriptionCounts(
  records: RegisteredSubscriptionRecord[],
): SubscriptionAggregateCounts {
  const activeByStreakWorstCategory: SubscriptionAggregateCounts["activeByStreakWorstCategory"] =
    {
      endpoint: 0,
      rejected: 0,
      transient: 0,
      healthy: 0,
    };
  const disabledByCategory: Record<StreakWorstCategory, number> = {
    endpoint: 0,
    rejected: 0,
    transient: 0,
  };

  let active = 0;
  let disabled = 0;

  for (const record of records) {
    if (record.status === "disabled") {
      disabled += 1;
      const cat =
        record.streakWorstCategory ??
        categoryFromDisabledReason(record.disabledReason);
      if (cat) {
        disabledByCategory[cat] += 1;
      }
      continue;
    }
    active += 1;
    if (record.consecutiveFailures <= 0) {
      activeByStreakWorstCategory.healthy += 1;
    } else if (record.streakWorstCategory) {
      activeByStreakWorstCategory[record.streakWorstCategory] += 1;
    } else {
      activeByStreakWorstCategory.healthy += 1;
    }
  }

  return {
    total: records.length,
    active,
    disabled,
    activeByStreakWorstCategory,
    disabledByCategory,
  };
}

function categoryFromDisabledReason(
  reason: string | undefined,
): StreakWorstCategory | undefined {
  if (!reason) {
    return undefined;
  }
  if (reason.startsWith("endpoint_")) {
    return "endpoint";
  }
  if (reason.startsWith("rejected_")) {
    return "rejected";
  }
  if (reason.startsWith("transient_")) {
    return "transient";
  }
  return undefined;
}

export function buildDeliveryHealthSummary(
  config: AppConfig,
): DeliveryHealthSummary | null {
  if (!config.subscriptions) {
    return null;
  }
  const settings = deliveryHealthSettings(config.subscriptions);
  return {
    endpointMaxConsecutiveFailures:
      settings.endpointMaxConsecutiveFailures,
    rejectedMaxConsecutiveFailures:
      settings.rejectedMaxConsecutiveFailures,
    transientMaxConsecutiveFailures:
      settings.transientMaxConsecutiveFailures,
    transientMinFailureSpanSeconds:
      settings.transientMinFailureSpanSeconds,
    maxRetryAfterSeconds: settings.maxRetryAfterSeconds,
    forwardHostAllowlistConfigured:
      (config.subscriptions.forwardHostAllowlist?.length ?? 0) > 0,
  };
}

export function buildGlobalStatusData(input: {
  config: AppConfig;
  configLoaded: boolean;
  dynamodbSubscriptionsReachable: boolean | "not_configured";
  subscriptionRecords: RegisteredSubscriptionRecord[] | null;
}): GlobalStatusData {
  const metrics = getRuntimeMetrics();
  return {
    service: {
      name: SERVICE_NAME,
      version: serviceVersion(),
      commit: serviceCommit(),
    },
    runtime: {
      uptimeSeconds: Math.floor(metrics.uptimeMs / 1000),
      lastWebhookReceivedAt: isoOrNull(metrics.lastWebhookReceivedAtMs),
      lastSuccessfulDeliveryAt: isoOrNull(
        metrics.lastSuccessfulDeliveryAtMs,
      ),
    },
    config: {
      allowlistPatterns: [...input.config.allowlist],
      staticRuleCount: input.config.rules.length,
      subscriptionsApiEnabled: Boolean(input.config.subscriptions),
      deliveryHealth: buildDeliveryHealthSummary(input.config),
    },
    subscriptions: input.subscriptionRecords
      ? aggregateSubscriptionCounts(input.subscriptionRecords)
      : null,
    components: {
      configLoaded: input.configLoaded,
      dynamodbSubscriptionsReachable: input.dynamodbSubscriptionsReachable,
    },
  };
}

/** Documented defaults when subscriptions block is absent (for usage text). */
export function defaultDeliveryHealthSummary(): DeliveryHealthSummary {
  return {
    endpointMaxConsecutiveFailures: DEFAULT_ENDPOINT_MAX_CONSECUTIVE,
    rejectedMaxConsecutiveFailures: DEFAULT_REJECTED_MAX_CONSECUTIVE,
    transientMaxConsecutiveFailures: DEFAULT_TRANSIENT_MAX_CONSECUTIVE,
    transientMinFailureSpanSeconds: DEFAULT_TRANSIENT_MIN_FAILURE_SPAN_SECONDS,
    maxRetryAfterSeconds: DEFAULT_MAX_RETRY_AFTER_SECONDS,
    forwardHostAllowlistConfigured: false,
  };
}