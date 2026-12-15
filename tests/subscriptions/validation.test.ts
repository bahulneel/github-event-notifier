import { describe, expect, it } from "vitest";
import { parseConfigYaml } from "../../src/config.js";
import {
  isValidSubscriptionLabel,
  normalizeSubscriptionBody,
  resolveSubscriptionTtlSeconds,
  validateForwardUrl,
  validateRepoPatterns,
} from "../../src/subscriptions/validation.js";
import type { SubscriptionsConfig } from "../../src/types.js";

const subs: SubscriptionsConfig = {
  defaultTtlSeconds: 100,
  maxTtlSeconds: 200,
  forwardHostAllowlist: ["allowed.example"],
  registrants: [],
};

describe("subscription validation", () => {
  it("validates labels", () => {
    expect(isValidSubscriptionLabel("mergeops-ci-failures")).toBe(true);
    expect(isValidSubscriptionLabel("x")).toBe(false);
    expect(isValidSubscriptionLabel("UPPER")).toBe(false);
  });

  it("requires https forward URLs and optional host allowlist", () => {
    expect(validateForwardUrl("http://allowed.example/h", subs)).toBe(false);
    expect(validateForwardUrl("https://allowed.example/h", subs)).toBe(true);
    expect(validateForwardUrl("https://other.example/h", subs)).toBe(false);
  });

  it("caps TTL", () => {
    expect(resolveSubscriptionTtlSeconds(undefined, subs)).toBe(100);
    expect(resolveSubscriptionTtlSeconds(500, subs)).toBe(200);
  });

  it("rejects repo patterns outside global allowlist", () => {
    const allowlist = ["your-org/*"];
    expect(validateRepoPatterns(["your-org/repo-a"], allowlist)).toBe(true);
    expect(validateRepoPatterns(["other-org/*"], allowlist)).toBe(false);
  });

  it("rejects non-forward subscription bodies", () => {
    const body = normalizeSubscriptionBody({
      forward: { url: "https://allowed.example/h" },
      event: "workflow_run",
      action: "completed",
    });
    expect(body?.forward.url).toContain("https://");
    expect(
      normalizeSubscriptionBody({
        forward: { url: "https://x" },
        event: "issue_comment",
        action: "created",
      }),
    ).toBeNull();
  });

  it("parses config with subscriptions", () => {
    const config = parseConfigYaml(`
allowlist: ["org/*"]
webhookSecrets:
  "*": { secretId: "s" }
github:
  tokenSecretId: "t"
subscriptions:
  registrants:
    - id: a
      keyHash: "abc"
      allowedLabelPrefixes: ["ci-"]
rules:
  - name: r
    event: workflow_run
    action: completed
    outcomes:
      - forward: { url: "https://example.com" }
`);
    expect(config.subscriptions?.registrants[0]?.id).toBe("a");
  });
});