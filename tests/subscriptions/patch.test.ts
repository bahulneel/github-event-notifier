import { describe, expect, it } from "vitest";
import {
  mergeSubscriptionPatch,
  parseSubscriptionPatch,
} from "../../src/subscriptions/validation.js";
import { buildSubscriptionRecord } from "../../src/subscriptions/store.js";

describe("subscription PATCH merge", () => {
  it("parses partial patch bodies", () => {
    expect(parseSubscriptionPatch({ match: { conclusion: "failure" } })).toEqual({
      match: { conclusion: "failure" },
    });
    expect(parseSubscriptionPatch({ expiresInSeconds: 50 })).toBeNull();
  });

  it("re-enables health when forward URL changes", () => {
    const base = buildSubscriptionRecord({
      label: "ci-x",
      forwardUrl: "https://example.com/old",
      event: "workflow_run",
      action: "completed",
      registrantId: "a",
      registeredAt: 1,
    });
    const disabled = {
      ...base,
      status: "disabled" as const,
      consecutiveFailures: 10,
      firstFailureAt: 1,
      lastFailureAt: 99,
    };
    const merged = mergeSubscriptionPatch(disabled, {
      forward: { url: "https://example.com/new" },
    });
    expect(merged.forwardUrl).toContain("/new");
    expect(merged.status).toBe("active");
    expect(merged.consecutiveFailures).toBe(0);
  });
});