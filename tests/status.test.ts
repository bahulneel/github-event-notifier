import { describe, expect, it } from "vitest";
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from "aws-lambda";
import {
  aggregateSubscriptionCounts,
  buildGlobalStatusData,
} from "../src/status/aggregate.js";
import {
  contentTypeForRepresentation,
  negotiateStatusRepresentation,
} from "../src/status/negotiate.js";
import { handleStatusRequest } from "../src/status/route.js";
import {
  renderStatusHtml,
  renderStatusJson,
  renderStatusText,
} from "../src/status/render.js";
import type { AppConfig, RegisteredSubscriptionRecord } from "../src/types.js";

const sampleConfig: AppConfig = {
  allowlist: ["ForMyEvent/*", "bahulneel/repo"],
  webhookSecrets: { "ForMyEvent/*": { secretId: "github-event-notifier/webhook/for" } },
  github: { tokenSecretId: "github-event-notifier/github/token" },
  subscriptions: {
    deliveryHealth: { endpointMaxConsecutiveFailures: 5 },
    registrants: [
      {
        id: "agent-1",
        keySecretId: "github-event-notifier/registrant/secret-key",
        allowedLabelPrefixes: ["mergeops-"],
      },
    ],
  },
  rules: [{ name: "rule-a", event: "workflow_run", action: "completed", outcomes: [] }],
};

const sensitiveRecords: RegisteredSubscriptionRecord[] = [
  {
    label: "mergeops-ci-failures",
    forwardUrl: "https://evil.example/hooks/secret-path",
    forwardSecretId: "github-event-notifier/forward/agent",
    registrantId: "agent-1",
    event: "workflow_run",
    action: "completed",
    status: "active",
    consecutiveFailures: 2,
    streakWorstCategory: "endpoint",
    registeredAt: 1,
  },
  {
    label: "mergeops-disabled",
    forwardUrl: "https://other.example/hook",
    registrantId: "agent-2",
    event: "workflow_run",
    action: "completed",
    status: "disabled",
    consecutiveFailures: 3,
    streakWorstCategory: "rejected",
    disabledReason: "rejected_failures:3",
    registeredAt: 2,
  },
];

function leakedStrings(): string[] {
  return [
    "mergeops-ci-failures",
    "mergeops-disabled",
    "https://evil.example",
    "https://other.example",
    "github-event-notifier/forward/agent",
    "github-event-notifier/registrant",
    "github-event-notifier/webhook",
    "github-event-notifier/github",
    "agent-1",
    "agent-2",
    "evil.example",
    "secret-path",
  ];
}

function assertNoLeaks(body: string): void {
  for (const needle of leakedStrings()) {
    expect(body.toLowerCase()).not.toContain(needle.toLowerCase());
  }
}

function statusCode(result: APIGatewayProxyResultV2): number {
  if (typeof result === "string") {
    return 0;
  }
  return result.statusCode ?? 0;
}

function resultBody(result: APIGatewayProxyResultV2): string {
  if (typeof result === "string") {
    return result;
  }
  return result.body ?? "";
}

function resultHeaders(
  result: APIGatewayProxyResultV2,
): { [header: string]: string | number | boolean } | undefined {
  if (typeof result === "string") {
    return undefined;
  }
  return result.headers;
}

function statusEvent(
  accept?: string,
  query?: Record<string, string>,
): APIGatewayProxyEventV2 {
  const headers: Record<string, string> = {};
  if (accept !== undefined) {
    headers.accept = accept;
  }
  return {
    version: "2.0",
    routeKey: "$default",
    rawPath: "/",
    rawQueryString: "",
    headers,
    requestContext: {
      accountId: "0",
      apiId: "local",
      domainName: "example.lambda-url.eu-west-2.on.aws",
      http: {
        method: "GET",
        path: "/",
        protocol: "HTTP/1.1",
        sourceIp: "127.0.0.1",
        userAgent: "test",
      },
      requestId: "req",
      routeKey: "$default",
      stage: "$default",
      time: "",
      timeEpoch: 0,
      domainPrefix: "example",
    },
    isBase64Encoded: false,
    queryStringParameters: query,
  };
}

describe("status content negotiation", () => {
  it("defaults to text for */* or missing Accept", () => {
    expect(negotiateStatusRepresentation("*/*")).toBe("text");
    expect(negotiateStatusRepresentation(undefined)).toBe("text");
  });

  it("honors Accept types", () => {
    expect(
      negotiateStatusRepresentation("text/html,application/xhtml+xml"),
    ).toBe("html");
    expect(negotiateStatusRepresentation("application/json")).toBe("json");
    expect(negotiateStatusRepresentation("text/plain")).toBe("text");
  });

  it("query format overrides Accept", () => {
    expect(
      negotiateStatusRepresentation("text/html", "json"),
    ).toBe("json");
    expect(
      negotiateStatusRepresentation("application/json", "plain"),
    ).toBe("text");
  });

  it("rejects unknown format override", () => {
    expect(negotiateStatusRepresentation("*/*", "xml")).toBe("invalid");
  });

  it("sets expected Content-Type per representation", () => {
    expect(contentTypeForRepresentation("html")).toContain("text/html");
    expect(contentTypeForRepresentation("text")).toContain("text/plain");
    expect(contentTypeForRepresentation("json")).toContain("application/json");
  });
});

describe("GET / representations", () => {
  const data = buildGlobalStatusData({
    config: sampleConfig,
    configLoaded: true,
    dynamodbSubscriptionsReachable: true,
    subscriptionRecords: sensitiveRecords,
  });

  it("aggregate counts omit per-label data", () => {
    const counts = aggregateSubscriptionCounts(sensitiveRecords);
    expect(counts.total).toBe(2);
    expect(counts.active).toBe(1);
    expect(counts.disabled).toBe(1);
    expect(counts.activeByStreakWorstCategory.endpoint).toBe(1);
    expect(counts.disabledByCategory.rejected).toBe(1);
  });

  it("json text and html do not leak secrets, urls, or labels", () => {
    const json = renderStatusJson(data);
    const text = renderStatusText(data);
    const html = renderStatusHtml(data);
    assertNoLeaks(json);
    assertNoLeaks(text);
    assertNoLeaks(html);
    expect(json).toContain("ForMyEvent/*");
    expect(text).toContain("Static rules: 1");
    expect(html).toContain("Delivery health");
  });

  it("includes delivery health thresholds from config", () => {
    const json = renderStatusJson(data);
    expect(json).toContain('"endpointMaxConsecutiveFailures": 5');
  });

  it("handleStatusRequest returns Vary: Accept and negotiated body", async () => {
    const res = await handleStatusRequest(statusEvent("application/json"), {
      loadConfig: async () => sampleConfig,
      subscriptionCache: {
        loadAll: async () => sensitiveRecords,
        invalidate: () => {},
      },
      subscriptionsTableConfigured: true,
    });
    expect(statusCode(res)).toBe(200);
    expect(resultHeaders(res)?.["Content-Type"]).toContain("application/json");
    expect(resultHeaders(res)?.Vary).toBe("Accept");
    assertNoLeaks(resultBody(res));
  });

  it("format query overrides Accept in handler", async () => {
    const res = await handleStatusRequest(
      statusEvent("application/json", { format: "html" }),
      {
        loadConfig: async () => sampleConfig,
        subscriptionCache: {
          loadAll: async () => [],
          invalidate: () => {},
        },
        subscriptionsTableConfigured: true,
      },
    );
    expect(resultHeaders(res)?.["Content-Type"]).toContain("text/html");
    expect(resultBody(res)).toContain("<!DOCTYPE html>");
  });

  it("returns 400 for invalid format query", async () => {
    const res = await handleStatusRequest(
      statusEvent("*/*", { format: "nope" }),
      {
        loadConfig: async () => sampleConfig,
        subscriptionCache: undefined,
        subscriptionsTableConfigured: false,
      },
    );
    expect(statusCode(res)).toBe(400);
  });
});