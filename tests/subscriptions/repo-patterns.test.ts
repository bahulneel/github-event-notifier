import { describe, expect, it } from "vitest";
import {
  broadPatternAllowedByAllowlist,
  isValidRepoPatternSyntax,
  subscriptionMatchesRepoPattern,
  validateSubscriptionRepoPatterns,
} from "../../src/subscriptions/repo-patterns.js";

describe("subscription repo patterns", () => {
  const allowlist = ["ForMyEvent/*", "other-org/single-repo"];

  it("validates syntax and length", () => {
    expect(isValidRepoPatternSyntax("ForMyEvent/*")).toBe(true);
    expect(isValidRepoPatternSyntax("ForMyEvent/for-my-chat")).toBe(true);
    expect(isValidRepoPatternSyntax("*")).toBe(false);
    expect(isValidRepoPatternSyntax("no-slash")).toBe(false);
    expect(isValidRepoPatternSyntax("")).toBe(false);
  });

  it("rejects empty pattern lists", () => {
    expect(validateSubscriptionRepoPatterns([], allowlist)).toBe(false);
  });

  it("rejects */* when allowlist is too broad", () => {
    expect(broadPatternAllowedByAllowlist("*/*", ["ForMyEvent/*"])).toBe(true);
    expect(broadPatternAllowedByAllowlist("*/*", ["*"])).toBe(false);
    expect(validateSubscriptionRepoPatterns(["*/*"], ["*"])).toBe(false);
    expect(validateSubscriptionRepoPatterns(["*/*"], ["ForMyEvent/*"])).toBe(
      true,
    );
  });

  it("matches case-insensitively", () => {
    expect(
      subscriptionMatchesRepoPattern(
        ["formyevent/for-my-*"],
        "ForMyEvent/for-my-chat",
      ),
    ).toBe(true);
    expect(
      subscriptionMatchesRepoPattern(["ForMyEvent/*"], "other-org/nope"),
    ).toBe(false);
  });

  it("requires patterns to fit allowlist", () => {
    expect(
      validateSubscriptionRepoPatterns(["other-org/*"], allowlist),
    ).toBe(false);
    expect(
      validateSubscriptionRepoPatterns(["ForMyEvent/for-my-*"], allowlist),
    ).toBe(true);
  });
});