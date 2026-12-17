import { describe, expect, it } from "vitest";
import { customEventNameMatches } from "../../src/custom-events/patterns.js";
import { ruleMatchesCustomEvent } from "../../src/matcher.js";
import type { CustomEventDelivery, RuleConfig } from "../../src/types.js";

describe("customEventNameMatches", () => {
  it("matches exact and prefix wildcard", () => {
    expect(customEventNameMatches("work_graph.changed", "work_graph.changed")).toBe(
      true,
    );
    expect(customEventNameMatches("work_graph.*", "work_graph.changed")).toBe(
      true,
    );
    expect(customEventNameMatches("work_graph.*", "other.changed")).toBe(false);
  });
});

describe("ruleMatchesCustomEvent", () => {
  const delivery: CustomEventDelivery = {
    source: "work-graph",
    event: "work_graph.changed",
    deliveryId: "d1",
    occurredAt: new Date().toISOString(),
    payload: { env: "prod", count: 2 },
  };

  const rule: RuleConfig = {
    name: "registered:dm-work-graph",
    event: "work_graph.*",
    action: "",
    source: "work-graph",
    filter: { env: "prod" },
    outcomes: [{ forward: { url: "https://example/h" } }],
  };

  it("matches source, wildcard event, and filter", () => {
    expect(ruleMatchesCustomEvent(rule, delivery)).toBe(true);
  });

  it("rejects wrong source or filter value", () => {
    expect(
      ruleMatchesCustomEvent(
        { ...rule, source: "other" },
        delivery,
      ),
    ).toBe(false);
    expect(
      ruleMatchesCustomEvent(
        { ...rule, filter: { env: "staging" } },
        delivery,
      ),
    ).toBe(false);
  });
});