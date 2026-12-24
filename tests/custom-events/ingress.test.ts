import { describe, expect, it, vi } from "vitest";
import { createMemoryDedupeStore } from "../../src/dedupe.js";
import {
  handleCustomEventIngress,
  matchCustomEventIngressRoute,
} from "../../src/events/route.js";
import { signPayload } from "../../src/signature.js";
import { hashApiKey } from "../../src/subscriptions/auth.js";
import { createSubscriptionCache } from "../../src/subscriptions/cache.js";
import { createMemorySubscriptionStore } from "../../src/subscriptions/store.js";
import { createMapSecretResolver } from "../../src/secrets.js";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import type { AppConfig } from "../../src/types.js";

function statusCode(result: APIGatewayProxyResultV2): number {
  if (typeof result === "string") {
    throw new Error("unexpected string result");
  }
  return result.statusCode ?? 0;
}

function jsonBody(result: APIGatewayProxyResultV2): Record<string, unknown> {
  if (typeof result === "string") {
    throw new Error("unexpected string result");
  }
  return JSON.parse(result.body ?? "{}") as Record<string, unknown>;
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
          keyHash: hashApiKey("ingress-key"),
          permissions: ["read", "write"],
          allowedLabelPrefixes: ["dm-"],
        },
      ],
    },
    rules: [],
  };
}

function event(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = { authorization: "Bearer ingress-key" },
): APIGatewayProxyEventV2 {
  return {
    version: "2.0",
    routeKey: "$default",
    rawPath: path,
    rawQueryString: "",
    headers,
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

describe("custom event ingress route", () => {
  it("matches POST /events/{source}", () => {
    expect(matchCustomEventIngressRoute("POST", "/events/work-graph")).toEqual({
      source: "work-graph",
    });
    expect(matchCustomEventIngressRoute("GET", "/events/work-graph")).toBeNull();
    expect(matchCustomEventIngressRoute("POST", "/events/")).toBeNull();
  });

  it("rejects read-only registrant keys", async () => {
    const readOnlyConfig = baseConfig();
    readOnlyConfig.subscriptions!.registrants[0] = {
      id: "dm",
      keyHash: hashApiKey("ingress-key"),
      permissions: ["read"],
      allowedLabelPrefixes: ["dm-"],
    };
    const res = await handleCustomEventIngress(
      event("POST", "/events/work-graph", {
        event: "work_graph.changed",
        payload: { x: 1 },
      }),
      { source: "work-graph" },
      {
        config: readOnlyConfig,
        resolveSecret: createMapSecretResolver({}).getSecretString,
        dedupe: createMemoryDedupeStore(),
      },
    );
    expect(statusCode(res)).toBe(403);
    expect(jsonBody(res).message).toMatch(/write permission/);
  });

  it("enforces writeSources when configured", async () => {
    const scopedConfig = baseConfig();
    scopedConfig.subscriptions!.registrants[0] = {
      ...scopedConfig.subscriptions!.registrants[0]!,
      permissions: ["write"],
      writeSources: ["allowed-source"],
    };
    const allowed = await handleCustomEventIngress(
      event("POST", "/events/allowed-source", {
        event: "evt.ok",
        payload: { a: 1 },
      }),
      { source: "allowed-source" },
      {
        config: scopedConfig,
        resolveSecret: createMapSecretResolver({}).getSecretString,
        dedupe: createMemoryDedupeStore(),
      },
    );
    expect(statusCode(allowed)).toBe(202);

    const denied = await handleCustomEventIngress(
      event("POST", "/events/other-source", {
        event: "evt.ok",
        payload: { a: 1 },
      }),
      { source: "other-source" },
      {
        config: scopedConfig,
        resolveSecret: createMapSecretResolver({}).getSecretString,
        dedupe: createMemoryDedupeStore(),
      },
    );
    expect(statusCode(denied)).toBe(403);
    expect(jsonBody(denied).message).toMatch(/source not permitted/);
  });

  it("rejects missing auth", async () => {
    const res = await handleCustomEventIngress(
      event(
        "POST",
        "/events/work-graph",
        { event: "work_graph.changed", payload: { x: 1 } },
        {},
      ),
      { source: "work-graph" },
      {
        config: baseConfig(),
        resolveSecret: createMapSecretResolver({}).getSecretString,
        dedupe: createMemoryDedupeStore(),
      },
    );
    expect(statusCode(res)).toBe(401);
  });

  it("validates payload and event name", async () => {
    const deps = {
      config: baseConfig(),
      resolveSecret: createMapSecretResolver({}).getSecretString,
      dedupe: createMemoryDedupeStore(),
    };
    expect(
      statusCode(
        await handleCustomEventIngress(
          event("POST", "/events/work-graph", {
            event: "INVALID",
            payload: {},
          }),
          { source: "work-graph" },
          deps,
        ),
      ),
    ).toBe(400);
    expect(
      statusCode(
        await handleCustomEventIngress(
          event("POST", "/events/work-graph", {
            event: "ok.e",
            payload: [],
          }),
          { source: "work-graph" },
          deps,
        ),
      ),
    ).toBe(400);
  });

  it("deduplicates on custom:{source}:{deliveryId}", async () => {
    const store = createMemorySubscriptionStore();
    const cache = createSubscriptionCache(store);
    const deps = {
      config: baseConfig(),
      resolveSecret: createMapSecretResolver({}).getSecretString,
      dedupe: createMemoryDedupeStore(),
      cache,
      subscriptionStore: store,
    };
    const body = {
      event: "work_graph.changed",
      deliveryId: "idem-1",
      payload: { kind: "sync" },
    };
    const first = await handleCustomEventIngress(
      event("POST", "/events/work-graph", body),
      { source: "work-graph" },
      deps,
    );
    expect(statusCode(first)).toBe(202);
    const second = await handleCustomEventIngress(
      event("POST", "/events/work-graph", body),
      { source: "work-graph" },
      deps,
    );
    expect(statusCode(second)).toBe(200);
    expect(jsonBody(second).deduplicated).toBe(true);
  });

  it("forwards with HMAC and respects host allowlist", async () => {
    const store = createMemorySubscriptionStore();
    const cache = createSubscriptionCache(store);
    const hookUrl = "https://agent-hook.example/custom";
    await store.put({
      label: "dm-work-graph",
      forwardUrl: hookUrl,
      forwardSecretId: "sig",
      event: "work_graph.*",
      action: "",
      source: "work-graph",
      filter: { region: "us-east-1" },
      status: "active",
      consecutiveFailures: 0,
      registrantId: "dm",
      registeredAt: 1,
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, text: async () => "" });
    vi.stubGlobal("fetch", fetchMock);

    const res = await handleCustomEventIngress(
      event("POST", "/events/work-graph", {
        event: "work_graph.changed",
        payload: { region: "us-east-1", nodes: 3 },
      }),
      { source: "work-graph" },
      {
        config: baseConfig(),
        resolveSecret: createMapSecretResolver({ sig: "hmac-secret" })
          .getSecretString,
        dedupe: createMemoryDedupeStore(),
        cache,
        subscriptionStore: store,
      },
    );

    expect(statusCode(res)).toBe(200);
    expect(jsonBody(res).forwarded).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0] as [
      string,
      { headers: Record<string, string>; body: string },
    ];
    expect(call[0]).toBe(hookUrl);
    const expectedSig = signPayload(call[1].body, "hmac-secret");
    expect(call[1].headers["X-Notifier-Signature"]).toBe(expectedSig);
    const forwarded = JSON.parse(call[1].body) as {
      kind: string;
      subscription: { label: string; registrant: string };
    };
    expect(forwarded.kind).toBe("custom_event");
    expect(forwarded.subscription).toEqual({
      label: "dm-work-graph",
      registrant: "dm",
    });
    vi.unstubAllGlobals();
  });

  it("does not match when filter fails", async () => {
    const store = createMemorySubscriptionStore();
    const cache = createSubscriptionCache(store);
    await store.put({
      label: "dm-work-graph",
      forwardUrl: "https://agent-hook.example/custom",
      event: "work_graph.changed",
      action: "",
      source: "work-graph",
      filter: { region: "eu-west-1" },
      status: "active",
      consecutiveFailures: 0,
      registrantId: "dm",
      registeredAt: 1,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, text: async () => "" }),
    );
    const res = await handleCustomEventIngress(
      event("POST", "/events/work-graph", {
        event: "work_graph.changed",
        payload: { region: "us-east-1" },
      }),
      { source: "work-graph" },
      {
        config: baseConfig(),
        resolveSecret: createMapSecretResolver({}).getSecretString,
        dedupe: createMemoryDedupeStore(),
        cache,
        subscriptionStore: store,
      },
    );
    expect(statusCode(res)).toBe(202);
    expect(jsonBody(res).matched).toBe(0);
    vi.unstubAllGlobals();
  });

});