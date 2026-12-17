import { describe, expect, it } from "vitest";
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
      deliveryHealth: {
        transientMinFailureSpanSeconds: 3600,
      },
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
  bearerToken = "test-api-key",
): APIGatewayProxyEventV2 {
  return {
    version: "2.0",
    routeKey: "$default",
    rawPath: path,
    rawQueryString: "",
    headers: {
      authorization: `Bearer ${bearerToken}`,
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
    expect(matchSubscriptionRoute("PATCH", "/subscriptions/ci-agent-x")?.kind).toBe(
      "patch",
    );
    expect(
      matchSubscriptionRoute("POST", "/subscriptions/ci-agent-x/renew"),
    ).toBeNull();
  });

  it("registers and replaces by label with takeover metadata", async () => {
    const store = createMemorySubscriptionStore();
    const cache = createSubscriptionCache(store, 60_000);
    const deps = {
      config: baseConfig(),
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
    expect(body1.status).toBe("active");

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
    expect(body2.consecutiveFailures).toBe(0);
  });

  it("requires read permission on subscription routes", async () => {
    const config = baseConfig();
    config.subscriptions!.registrants.push({
      id: "writer",
      keyHash: hashApiKey("write-only-key"),
      permissions: ["write"],
    });
    const store = createMemorySubscriptionStore();
    const cache = createSubscriptionCache(store);
    const deps = {
      config,
      store,
      cache,
      resolveSecret: createMapSecretResolver({}).getSecretString,
    };

    const forbiddenList = await handleSubscriptionRequest(
      event("GET", "/subscriptions", undefined, "write-only-key"),
      { kind: "list" },
      deps,
    );
    expect(statusCode(forbiddenList)).toBe(403);
    expect(JSON.parse(resultBody(forbiddenList)).message).toMatch(/read permission/);

    config.subscriptions!.registrants.push({
      id: "both",
      keyHash: hashApiKey("read-write-key"),
      permissions: ["read", "write"],
      allowedLabelPrefixes: ["ci-agent-"],
    });
    const allowed = await handleSubscriptionRequest(
      event("GET", "/subscriptions", undefined, "read-write-key"),
      { kind: "list" },
      deps,
    );
    expect(statusCode(allowed)).toBe(200);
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

  it("PATCH keeps registrant and exposes health fields on GET", async () => {
    const store = createMemorySubscriptionStore();
    const cache = createSubscriptionCache(store);
    const deps = {
      config: baseConfig(),
      store,
      cache,
      resolveSecret: createMapSecretResolver({}).getSecretString,
    };
    await handleSubscriptionRequest(
      event("PUT", "/subscriptions/ci-agent-patch", {
        forward: { url: "https://agent-hook.example/original" },
        event: "workflow_run",
        action: "completed",
      }),
      { kind: "put", label: "ci-agent-patch" },
      deps,
    );
    const patched = await handleSubscriptionRequest(
      event("PATCH", "/subscriptions/ci-agent-patch", {
        forward: { url: "https://agent-hook.example/updated" },
      }),
      { kind: "patch", label: "ci-agent-patch" },
      deps,
    );
    expect(statusCode(patched)).toBe(200);
    const body = JSON.parse(resultBody(patched));
    expect(body.forward.url).toContain("updated");
    expect(body.status).toBe("active");
    expect(body.consecutiveFailures).toBe(0);

    const getRes = await handleSubscriptionRequest(
      event("GET", "/subscriptions/ci-agent-patch"),
      { kind: "get", label: "ci-agent-patch" },
      deps,
    );
    const getBody = JSON.parse(resultBody(getRes));
    expect(getBody.lastSuccessAt).toBeUndefined();

    const missing = await handleSubscriptionRequest(
      event("PATCH", "/subscriptions/ci-agent-missing", {}),
      { kind: "patch", label: "ci-agent-missing" },
      deps,
    );
    expect(statusCode(missing)).toBe(404);
  });
});