import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import type { AppConfig } from "../types.js";
import type { CachedSubscriptionLoader } from "../subscriptions/cache.js";
import { normalizePromptPath } from "../prompt/render.js";
import { buildGlobalStatusData } from "./aggregate.js";
import {
  contentTypeForRepresentation,
  negotiateStatusRepresentation,
} from "./negotiate.js";
import { renderStatusBody } from "./render.js";

export function isStatusRequest(method: string, rawPath: string): boolean {
  return (
    method.toUpperCase() === "GET" &&
    normalizePromptPath(rawPath) === "/"
  );
}

function headerValue(
  headers: Record<string, string | undefined> | undefined,
  name: string,
): string | undefined {
  if (!headers) {
    return undefined;
  }
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) {
      return value;
    }
  }
  return undefined;
}

export async function handleStatusRequest(
  event: APIGatewayProxyEventV2,
  deps: {
    loadConfig: () => Promise<AppConfig>;
    subscriptionCache: CachedSubscriptionLoader | undefined;
    subscriptionsTableConfigured: boolean;
  },
): Promise<APIGatewayProxyResultV2> {
  const representation = negotiateStatusRepresentation(
    headerValue(event.headers, "accept"),
    event.queryStringParameters?.format,
  );
  if (representation === "invalid") {
    return {
      statusCode: 400,
      headers: {
        "Content-Type": "application/json",
        Vary: "Accept",
      },
      body: JSON.stringify({
        error: "invalid format query parameter",
        accepted: ["html", "text", "json"],
      }),
    };
  }

  let config: AppConfig | undefined;
  let configLoaded = false;
  try {
    config = await deps.loadConfig();
    configLoaded = true;
  } catch (err) {
    console.error(err);
  }

  let dynamodbSubscriptionsReachable: boolean | "not_configured" =
    "not_configured";
  let subscriptionRecords = null;
  if (
    config?.subscriptions &&
    deps.subscriptionsTableConfigured &&
    deps.subscriptionCache
  ) {
    try {
      subscriptionRecords = await deps.subscriptionCache.loadAll();
      dynamodbSubscriptionsReachable = true;
    } catch (err) {
      console.error(err);
      dynamodbSubscriptionsReachable = false;
    }
  }

  if (!config) {
    const fallback = buildGlobalStatusData({
      config: {
        allowlist: [],
        webhookSecrets: {},
        github: { tokenSecretId: "" },
        rules: [],
      },
      configLoaded: false,
      dynamodbSubscriptionsReachable,
      subscriptionRecords,
    });
    const body = renderStatusBody(fallback, representation);
    return {
      statusCode: 503,
      headers: {
        "Content-Type": contentTypeForRepresentation(representation),
        Vary: "Accept",
      },
      body,
    };
  }

  const data = buildGlobalStatusData({
    config,
    configLoaded,
    dynamodbSubscriptionsReachable,
    subscriptionRecords,
  });

  const statusCode =
    configLoaded &&
    dynamodbSubscriptionsReachable !== false
      ? 200
      : dynamodbSubscriptionsReachable === false
        ? 503
        : 200;

  return {
    statusCode,
    headers: {
      "Content-Type": contentTypeForRepresentation(representation),
      Vary: "Accept",
    },
    body: renderStatusBody(data, representation),
  };
}