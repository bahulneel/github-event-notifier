const instanceStartedAtMs = Date.now();

let lastWebhookReceivedAtMs: number | undefined;
let lastSuccessfulDeliveryAtMs: number | undefined;

export function recordWebhookReceived(): void {
  lastWebhookReceivedAtMs = Date.now();
}

export function recordSuccessfulDelivery(): void {
  lastSuccessfulDeliveryAtMs = Date.now();
}

export function getRuntimeMetrics(): {
  instanceStartedAtMs: number;
  uptimeMs: number;
  lastWebhookReceivedAtMs?: number;
  lastSuccessfulDeliveryAtMs?: number;
} {
  return {
    instanceStartedAtMs,
    uptimeMs: Date.now() - instanceStartedAtMs,
    lastWebhookReceivedAtMs,
    lastSuccessfulDeliveryAtMs,
  };
}

/** Test-only reset */
export function resetRuntimeMetricsForTests(): void {
  lastWebhookReceivedAtMs = undefined;
  lastSuccessfulDeliveryAtMs = undefined;
}