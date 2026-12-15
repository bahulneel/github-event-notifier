import { describe, expect, it } from "vitest";
import {
  authenticateSubscriptionRequest,
  hashApiKey,
  labelMatchesAllowedPrefixes,
  registrantMayManageLabel,
} from "../../src/subscriptions/auth.js";
import { createMapSecretResolver } from "../../src/secrets.js";
import type { SubscriptionsConfig } from "../../src/types.js";

const subscriptions: SubscriptionsConfig = {
  defaultTtlSeconds: 3600,
  registrants: [
    {
      id: "pool-a",
      keyHash: hashApiKey("secret-key-a"),
      allowedLabelPrefixes: ["ci-agent-"],
    },
    {
      id: "pool-b",
      keySecretId: "keys/pool-b",
      allowedLabelPrefixes: ["mergeops-"],
    },
  ],
};

describe("subscription auth", () => {
  it("authenticates via keyHash with constant-time style rejection", async () => {
    const resolve = createMapSecretResolver({}).getSecretString;
    const ok = await authenticateSubscriptionRequest(
      "Bearer secret-key-a",
      undefined,
      subscriptions,
      resolve,
    );
    expect(ok?.registrant.id).toBe("pool-a");

    const bad = await authenticateSubscriptionRequest(
      "Bearer wrong",
      undefined,
      subscriptions,
      resolve,
    );
    expect(bad).toBeNull();
  });

  it("authenticates via keySecretId", async () => {
    const resolve = createMapSecretResolver({
      "keys/pool-b": "pool-b-token",
    }).getSecretString;
    const ok = await authenticateSubscriptionRequest(
      undefined,
      "pool-b-token",
      subscriptions,
      resolve,
    );
    expect(ok?.registrant.id).toBe("pool-b");
  });

  it("scopes labels by prefix", () => {
    expect(labelMatchesAllowedPrefixes("ci-agent-failures", ["ci-agent-"])).toBe(
      true,
    );
    expect(
      registrantMayManageLabel(subscriptions.registrants[0]!, "mergeops-x"),
    ).toBe(false);
  });
});