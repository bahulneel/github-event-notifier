import { describe, expect, it, vi } from "vitest";
import { hashApiKey } from "../../src/subscriptions/auth.js";
import { createSubscriptionCache } from "../../src/subscriptions/cache.js";
import {
  handleSubscriptionRequest,
  matchSubscriptionRoute,
} from "../../src/subscriptions/routes.js";
import { createMemorySubscriptionStore } from "../../src/subscriptions/store.js";
import { createMapSecretResolver } from "../../src/secrets.js";
import type { AppConfig } from "../../src/types.js";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";

function statusCode(result: APIGatewayProxyResultV2): number {
  if (typeof result === "string") {
    throw new Error("unexpected string result");
  }
  return result.statusCode ?? 0;
}

function resultBody(result: APIGatewayProxyResultV2): string {
  if (typeof result === "string") {
    return result;
  }
  return result.body ?? "";
}

function baseConfig(): AppConfig {
  return {
    allowlist: ["your-org/*"],
    webhookSecrets: { "*": { secretId: "wh" } },
    github: { tokenSecretId: "gh" },
    subscriptions: {
      defaultTtlSeconds: 3600,
      maxTtlSeconds: 7200,
      forwardHostAllowlist: ["agent-hook.example"],
      registrants: [
        {
          id: "agent-1",
          keyHash: hashApiKey("test-api-key"),
          allowedLabelPrefixes: ["ci-agent-"],
        },
      ],
    },
    rules: [
      {
        name: "static",
        event: "workflow_run",
        action: "completed",
        outcomes: [{ forward: { url: "https://static.example/h" } }],
      },
    ],
  };
}

function event(
  method: string,
  path: string,
  body?: unknown,
): APIGatewayProxyEventV2 {
  return {
    version: "2.0",
    routeKey: "$default",
    rawPath: path,
    rawQueryString: "",
    headers: {
      authorization: "Bearer test-api-key",
    },
    requestContext: {
      accountId: "0",
      apiId: "local",
      domainName: "localhost",
      domainPrefix: "localhost",
      http: {
        method,
        path,
        protocol: "HTTP/1.1",
        sourceIp: "127.0.0.1",
        userAgent: "test",
      },
      requestId: "req",
      routeKey: "$default",
      stage: "$default",
      time: "",
      timeEpoch: 0,
    },
    isBase64Encoded: false,
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

describe("subscription routes", () => {
  it("matches REST paths", () => {
    expect(matchSubscriptionRoute("GET", "/subscriptions")?.kind).toBe("list");
    expect(matchSubscriptionRoute("PUT", "/subscriptions/ci-agent-x")?.kind).toBe(
      "put",
    );
    expect(
      matchSubscriptionRoute("POST", "/subscriptions/ci-agent-x/renew")?.kind,
    ).toBe("renew");
  });

  it("registers and replaces by label with takeover metadata", async () => {
    const store = createMemorySubscriptionStore();
    const cache = createSubscriptionCache(store, 60_000);
    const config = baseConfig();
    const deps = {
      config,
      store,
      cache,
      resolveSecret: createMapSecretResolver({}).getSecretString,
    };

    const put1 = await handleSubscriptionRequest(
      event("PUT", "/subscriptions/ci-agent-failures", {
        forward: { url: "https://agent-hook.example/a" },
        event: "workflow_run",
        action: "completed",
        match: { conclusion: "failure" },
      }),
      { kind: "put", label: "ci-agent-failures" },
      deps,
    );
    expect(statusCode(put1)).toBe(200);

    const body1 = JSON.parse(resultBody(put1));
    expect(body1.registrantId).toBe("agent-1");

    const put2 = await handleSubscriptionRequest(
      event("PUT", "/subscriptions/ci-agent-failures", {
        forward: { url: "https://agent-hook.example/b" },
        event: "workflow_run",
        action: "completed",
      }),
      { kind: "put", label: "ci-agent-failures" },
      deps,
    );
    const body2 = JSON.parse(resultBody(put2));
    expect(body2.forward.url).toContain("/b");
    expect(body2.previousForwardUrlHost).toBe("agent-hook.example");
    expect(body2.lastReplacedAt).toBeDefined();
  });

  it("rejects forward-only violations and prefix scope", async () => {
    const store = createMemorySubscriptionStore();
    const cache = createSubscriptionCache(store);
    const deps = {
      config: baseConfig(),
      store,
      cache,
      resolveSecret: createMapSecretResolver({}).getSecretString,
    };

    const wrongPrefix = await handleSubscriptionRequest(
      event("PUT", "/subscriptions/other-label", {
        forward: { url: "https://agent-hook.example/a" },
        event: "workflow_run",
        action: "completed",
      }),
      { kind: "put", label: "other-label" },
      deps,
    );
    expect(statusCode(wrongPrefix)).toBe(403);

    const rerunAttempt = await handleSubscriptionRequest(
      event("PUT", "/subscriptions/ci-agent-bad", {
        outcomes: [{ action: "rerun-failed-jobs" }],
        forward: { url: "https://agent-hook.example/a" },
        event: "workflow_run",
        action: "completed",
      }),
      { kind: "put", label: "ci-agent-bad" },
      deps,
    );
    expect(statusCode(rerunAttempt)).toBe(400);
  });

  it("renews expiry", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2020-01-01T00:00:00Z"));
    const store = createMemorySubscriptionStore();
    const cache = createSubscriptionCache(store);
    const deps = {
      config: baseConfig(),
      store,
      cache,
      resolveSecret: createMapSecretResolver({}).getSecretString,
    };
    await handleSubscriptionRequest(
      event("PUT", "/subscriptions/ci-agent-renew", {
        forward: { url: "https://agent-hook.example/a" },
        event: "workflow_run",
        action: "completed",
      }),
      { kind: "put", label: "ci-agent-renew" },
      deps,
    );
    vi.advanceTimersByTime(1000);
    const renewed = await handleSubscriptionRequest(
      event("POST", "/subscriptions/ci-agent-renew/renew", {}),
      { kind: "renew", label: "ci-agent-renew" },
      deps,
    );
    expect(statusCode(renewed)).toBe(200);
    const body = JSON.parse(resultBody(renewed));
    expect(body.expiresAt).toBeGreaterThan(1577836800);
    vi.useRealTimers();
  });
});