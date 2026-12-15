import { describe, expect, it, vi } from "vitest";
import { parseRetryAfterSeconds } from "../../src/forward.js";
import {
  applyCountableFailureToRecord,
  applyForwardSuccessToRecord,
  applyThrottledToRecord,
  classifyForwardResult,
  deliveryHealthSettings,
  handleRegisteredForwardResult,
  isSubscriptionForwardable,
  shouldDisableAfterFailureStreak,
} from "../../src/subscriptions/health.js";
import { createMemorySubscriptionStore } from "../../src/subscriptions/store.js";
import { buildSubscriptionRecord } from "../../src/subscriptions/store.js";
import type { RegisteredSubscriptionRecord } from "../../src/types.js";

function baseRecord(
  overrides: Partial<RegisteredSubscriptionRecord> = {},
): RegisteredSubscriptionRecord {
  return {
    ...buildSubscriptionRecord({
      label: "ci-test",
      forwardUrl: "https://agent.example/h",
      event: "workflow_run",
      action: "completed",
      registrantId: "a",
      registeredAt: 1,
    }),
    ...overrides,
  };
}

const settings = deliveryHealthSettings({ registrants: [] });

describe("forward health categories", () => {
  it("classifies status codes", () => {
    expect(classifyForwardResult({ kind: "success", status: 204 })).toBe(
      "success",
    );
    expect(classifyForwardResult({ kind: "http_error", status: 410 })).toBe(
      "gone",
    );
    expect(classifyForwardResult({ kind: "http_error", status: 404 })).toBe(
      "endpoint",
    );
    expect(classifyForwardResult({ kind: "http_error", status: 301 })).toBe(
      "endpoint",
    );
    expect(classifyForwardResult({ kind: "http_error", status: 400 })).toBe(
      "rejected",
    );
    expect(classifyForwardResult({ kind: "http_error", status: 402 })).toBe(
      "rejected",
    );
    expect(classifyForwardResult({ kind: "http_error", status: 429 })).toBe(
      "throttled",
    );
    expect(classifyForwardResult({ kind: "http_error", status: 302 })).toBe(
      "transient",
    );
    expect(classifyForwardResult({ kind: "http_error", status: 503 })).toBe(
      "transient",
    );
    expect(classifyForwardResult({ kind: "network_error" })).toBe("transient");
  });

  it("disables endpoint after 3 consecutive with worst-category rule", () => {
    let r = baseRecord();
    r = applyCountableFailureToRecord(
      r,
      "transient",
      { kind: "http_error", status: 503 },
      settings,
      10,
    );
    r = applyCountableFailureToRecord(
      r,
      "transient",
      { kind: "http_error", status: 503 },
      settings,
      20,
    );
    expect(r.status).toBe("active");
    r = applyCountableFailureToRecord(
      r,
      "endpoint",
      { kind: "http_error", status: 404 },
      settings,
      30,
    );
    expect(r.streakWorstCategory).toBe("endpoint");
    expect(r.status).toBe("disabled");
    expect(r.disabledReason).toContain("endpoint_failures:3");
  });

  it("requires span for transient-only streak", () => {
    let r = baseRecord();
    for (let i = 1; i <= 9; i += 1) {
      r = applyCountableFailureToRecord(
        r,
        "transient",
        { kind: "network_error" },
        settings,
        i,
      );
    }
    expect(shouldDisableAfterFailureStreak(r, settings, 100)).toBe(false);
    r = applyCountableFailureToRecord(
      r,
      "transient",
      { kind: "network_error" },
      settings,
      100_000,
    );
    expect(r.status).toBe("disabled");
    expect(r.disabledReason).toContain("transient_failures:10");
  });

  it("throttled records retryAfterUntil without incrementing failures", () => {
    const r = baseRecord({ consecutiveFailures: 2 });
    const updated = applyThrottledToRecord(
      r,
      { kind: "http_error", status: 429, retryAfterHeader: "120" },
      settings,
      1000,
    );
    expect(updated.consecutiveFailures).toBe(2);
    expect(updated.retryAfterUntil).toBe(1120);
    expect(isSubscriptionForwardable(updated, 1100)).toBe(false);
    expect(isSubscriptionForwardable(updated, 1200)).toBe(true);
  });

  it("410 deletes subscription", async () => {
    const store = createMemorySubscriptionStore();
    await store.put(baseRecord());
    const invalidate = vi.fn();
    await handleRegisteredForwardResult(
      "ci-test",
      { kind: "http_error", status: 410 },
      { store, subscriptions: { registrants: [] }, invalidateCache: invalidate },
    );
    expect(await store.get("ci-test")).toBeUndefined();
  });

  it("success resets streak", () => {
    const r = baseRecord({
      consecutiveFailures: 5,
      streakWorstCategory: "endpoint",
      status: "disabled",
      disabledReason: "x",
    });
    const ok = applyForwardSuccessToRecord(r, 99);
    expect(ok.consecutiveFailures).toBe(0);
    expect(ok.status).toBe("active");
    expect(ok.streakWorstCategory).toBeUndefined();
    expect(ok.lastActionTaken).toBe("success_reset");
  });
});

describe("parseRetryAfterSeconds", () => {
  it("caps retry-after", () => {
    expect(parseRetryAfterSeconds("99999", 0, 3600)).toBe(3600);
    expect(parseRetryAfterSeconds("30", 0, 3600)).toBe(30);
  });
});