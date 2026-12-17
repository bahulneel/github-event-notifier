import { describe, expect, it } from "vitest";
import { hashApiKey } from "../../src/subscriptions/auth.js";
import { createSubscriptionCache } from "../../src/subscriptions/cache.js";
import {
  handleSubscriptionRequest,
  matchSubscriptionRoute,
} from "../../src/subscriptions/routes.js";
import { createMemorySubscriptionStore } from "../../src/subscriptions/store.js";
import {
  normalizeSubscriptionBody,
  validateSubscriptionRegistration,
} from "../../src/subscriptions/validation.js";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import type { AppConfig } from "../../src/types.js";

function statusCode(result: APIGatewayProxyResultV2): number {
  if (typeof result === "string") {
    throw new Error("unexpected string result");
  }
  return result.statusCode ?? 0;
}

function baseConfig(): AppConfig {
  return {
    allowlist: ["your-org/*"],
    webhookSecrets: { "*": { secretId: "wh" } },
    github: { tokenSecretId: "gh" },
    subscriptions: {
      forwardHostAllowlist: ["agent-hook.example"],
      registrants: [
        {
          id: "dm",
          keyHash: hashApiKey("test-api-key"),
          allowedLabelPrefixes: ["dm-"],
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

function event(method: string, path: string, body?: unknown): APIGatewayProxyEventV2 {
  return {
    version: "2.0",
    routeKey: "$default",
    rawPath: path,
    rawQueryString: "",
    headers: { authorization: "Bearer test-api-key" },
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

describe("custom-event subscriptions", () => {
  it("normalizes custom event subscription bodies", () => {
    const normalized = normalizeSubscriptionBody({
      forward: { url: "https://agent-hook.example/h" },
      event: "work_graph.*",
      source: "work-graph",
      filter: { tier: "prod" },
    });
    expect(normalized?.source).toBe("work-graph");
    expect(normalized?.event).toBe("work_graph.*");
    expect(normalized?.repos).toBeUndefined();
  });

  it("skips repo allowlist for custom events", () => {
    const normalized = normalizeSubscriptionBody({
      forward: { url: "https://agent-hook.example/h" },
      event: "work_graph.changed",
      source: "work-graph",
    })!;
    expect(
      validateSubscriptionRegistration(
        baseConfig(),
        normalized,
        baseConfig().subscriptions!,
      ),
    ).toBe(true);
  });

  it("CRUD via subscription routes", async () => {
    const store = createMemorySubscriptionStore();
    const cache = createSubscriptionCache(store);
    const deps = {
      config: baseConfig(),
      store,
      cache,
      resolveSecret: async () => "",
    };

    const putRoute = matchSubscriptionRoute(
      "PUT",
      "/subscriptions/dm-work-graph",
    )!;
    expect(putRoute.kind).toBe("put");

    const put = await handleSubscriptionRequest(
      event("PUT", "/subscriptions/dm-work-graph", {
        forward: { url: "https://agent-hook.example/hook" },
        event: "work_graph.*",
        source: "work-graph",
        filter: { region: "us-east-1" },
      }),
      putRoute,
      deps,
    );
    expect(statusCode(put)).toBe(200);

    const get = await handleSubscriptionRequest(
      event("GET", "/subscriptions/dm-work-graph"),
      { kind: "get", label: "dm-work-graph" },
      deps,
    );
    const body = JSON.parse(
      (typeof get === "string" ? get : get.body) ?? "{}",
    ) as { source: string; filter: Record<string, string> };
    expect(body.source).toBe("work-graph");
    expect(body.filter.region).toBe("us-east-1");

    const patch = await handleSubscriptionRequest(
      event("PATCH", "/subscriptions/dm-work-graph", {
        filter: { region: "eu-west-1" },
      }),
      { kind: "patch", label: "dm-work-graph" },
      deps,
    );
    expect(statusCode(patch)).toBe(200);

    const del = await handleSubscriptionRequest(
      event("DELETE", "/subscriptions/dm-work-graph"),
      { kind: "delete", label: "dm-work-graph" },
      deps,
    );
    expect(statusCode(del)).toBe(204);
  });

  it("rejects forward URL outside host allowlist", async () => {
    const store = createMemorySubscriptionStore();
    const cache = createSubscriptionCache(store);
    const deps = {
      config: baseConfig(),
      store,
      cache,
      resolveSecret: async () => "",
    };
    const put = await handleSubscriptionRequest(
      event("PUT", "/subscriptions/dm-work-graph", {
        forward: { url: "https://evil.example/hook" },
        event: "work_graph.changed",
        source: "work-graph",
      }),
      { kind: "put", label: "dm-work-graph" },
      deps,
    );
    expect(statusCode(put)).toBe(403);
  });
});