import { describe, expect, it } from "vitest";
import {
  mergeSubscriptionPatch,
  parseSubscriptionPatch,
} from "../../src/subscriptions/validation.js";
import { buildSubscriptionRecord } from "../../src/subscriptions/store.js";
import type { SubscriptionsConfig } from "../../src/types.js";

const subs: SubscriptionsConfig = {
  defaultTtlSeconds: 100,
  maxTtlSeconds: 200,
  registrants: [],
};

describe("subscription PATCH merge", () => {
  it("parses partial patch bodies", () => {
    expect(parseSubscriptionPatch({ expiresInSeconds: 50 })).toEqual({
      expiresInSeconds: 50,
    });
    expect(parseSubscriptionPatch({ event: "issue_comment" })).not.toBeNull();
  });

  it("empty patch renews TTL from default", () => {
    const base = buildSubscriptionRecord({
      label: "ci-x",
      forwardUrl: "https://example.com/h",
      event: "workflow_run",
      action: "completed",
      expiresAt: 10,
      registrantId: "a",
      registeredAt: 1,
    });
    const merged = mergeSubscriptionPatch(base, {}, subs, 1000);
    expect(merged.expiresAt).toBe(1100);
    expect(merged.registrantId).toBe("a");
  });
});