import { describe, expect, it } from "vitest";
import {
  isRepoAllowlisted,
  resolveWebhookSecretId,
} from "../src/config.js";

describe("allowlist and webhook secret resolution", () => {
  const allowlist = ["your-org/*", "other-org/single-repo"];

  it("matches org wildcards", () => {
    expect(isRepoAllowlisted("your-org/example-repo", allowlist)).toBe(true);
    expect(isRepoAllowlisted("your-org/nested/repo", allowlist)).toBe(false);
    expect(isRepoAllowlisted("other-org/single-repo", allowlist)).toBe(true);
    expect(isRepoAllowlisted("other-org/other", allowlist)).toBe(false);
  });

  it("resolves repo-specific secret before org fallback", () => {
    const secrets = {
      "your-org/example-repo": { secretId: "repo-secret" },
      "your-org": { secretId: "org-secret" },
      "*": { secretId: "default-secret" },
    };
    expect(resolveWebhookSecretId("your-org/example-repo", secrets)).toBe(
      "repo-secret",
    );
    expect(resolveWebhookSecretId("your-org/other", secrets)).toBe("org-secret");
    expect(resolveWebhookSecretId("unknown/a", secrets)).toBe("default-secret");
  });
});