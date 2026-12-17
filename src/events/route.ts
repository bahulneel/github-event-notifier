import { randomUUID } from "node:crypto";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import type { DedupeStore } from "../dedupe.js";
import { isValidSourceSlug } from "../custom-events/patterns.js";
import {
  isPlainJsonObject,
  isValidIngressEventName,
  validateOccurredAt,
} from "../custom-events/validate.js";
import { processCustomEvent } from "../process-custom-event.js";
import { registeredRecordsToCustomEventRules } from "../subscriptions/registered-rules.js";
import {
  authenticateSubscriptionRequest,
  registrantHasWritePermission,
  registrantMayEmitToSource,
} from "../subscriptions/auth.js";
import type { CachedSubscriptionLoader } from "../subscriptions/cache.js";
import type { SubscriptionStore } from "../subscriptions/store.js";
import type { AppConfig, CustomEventDelivery } from "../types.js";

export type CustomEventRouteDeps = {
  config: AppConfig;
  resolveSecret: (secretId: string) => Promise<string>;
  dedupe: DedupeStore;
  cache?: CachedSubscriptionLoader;
  subscriptionStore?: SubscriptionStore;
};

function jsonResponse(
  statusCode: number,
  body: unknown,
): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

function normalizePath(rawPath: string): string {
  if (!rawPath || rawPath === "") {
    return "/";
  }
  return rawPath.endsWith("/") && rawPath.length > 1
    ? rawPath.slice(0, -1)
    : rawPath;
}

export function matchCustomEventIngressRoute(
  method: string,
  rawPath: string,
): { source: string } | null {
  if (method !== "POST") {
    return null;
  }
  const path = normalizePath(rawPath);
  if (!path.startsWith("/events/")) {
    return null;
  }
  const source = path.slice("/events/".length);
  if (!source || source.includes("/")) {
    return null;
  }
  return { source };
}

function readRawBody(event: APIGatewayProxyEventV2): string {
  const raw = event.body ?? "";
  return event.isBase64Encoded
    ? Buffer.from(raw, "base64").toString("utf8")
    : raw;
}

type IngressBody = {
  event?: unknown;
  deliveryId?: unknown;
  occurredAt?: unknown;
  payload?: unknown;
};

export async function handleCustomEventIngress(
  event: APIGatewayProxyEventV2,
  route: { source: string },
  deps: CustomEventRouteDeps,
): Promise<APIGatewayProxyResultV2> {
  if (!isValidSourceSlug(route.source)) {
    return jsonResponse(400, { error: "invalid source" });
  }

  const subscriptions = deps.config.subscriptions;
  if (!subscriptions?.registrants?.length) {
    return jsonResponse(503, { error: "subscriptions not configured" });
  }

  const auth = await authenticateSubscriptionRequest(
    event.headers.authorization,
    event.headers["x-api-key"],
    subscriptions,
    deps.resolveSecret,
  );
  if (!auth) {
    return jsonResponse(401, { error: "unauthorized" });
  }
  if (!registrantHasWritePermission(auth.registrant)) {
    return jsonResponse(403, {
      error: "forbidden",
      message: "registrant key lacks write permission",
    });
  }
  if (!registrantMayEmitToSource(auth.registrant, route.source)) {
    return jsonResponse(403, {
      error: "forbidden",
      message: "source not permitted for this registrant key",
    });
  }

  const text = readRawBody(event).trim();
  if (!text) {
    return jsonResponse(400, { error: "invalid body" });
  }
  let parsed: IngressBody;
  try {
    parsed = JSON.parse(text) as IngressBody;
  } catch {
    return jsonResponse(400, { error: "invalid body" });
  }
  if (!isPlainJsonObject(parsed)) {
    return jsonResponse(400, { error: "invalid body" });
  }

  if (typeof parsed.event !== "string" || !isValidIngressEventName(parsed.event)) {
    return jsonResponse(400, { error: "invalid event" });
  }
  if (!isPlainJsonObject(parsed.payload)) {
    return jsonResponse(400, { error: "invalid payload" });
  }

  let deliveryId: string;
  if (parsed.deliveryId === undefined) {
    deliveryId = randomUUID();
  } else if (
    typeof parsed.deliveryId !== "string" ||
    parsed.deliveryId.length === 0 ||
    parsed.deliveryId.length > 128
  ) {
    return jsonResponse(400, { error: "invalid deliveryId" });
  } else {
    deliveryId = parsed.deliveryId;
  }

  let occurredAt: string;
  if (parsed.occurredAt === undefined) {
    occurredAt = new Date().toISOString();
  } else if (
    typeof parsed.occurredAt !== "string" ||
    !validateOccurredAt(parsed.occurredAt)
  ) {
    return jsonResponse(400, { error: "invalid occurredAt" });
  } else {
    occurredAt = parsed.occurredAt;
  }

  const dedupeKey = `custom:${route.source}:${deliveryId}`;
  const ttl =
    deps.config.dedupe?.ttlSeconds ??
    Number(process.env.DEDUPE_TTL_SECONDS ?? "604800");
  const isNew = await deps.dedupe.tryRecordDelivery(dedupeKey, ttl);
  if (!isNew) {
    return jsonResponse(200, {
      deliveryId,
      source: route.source,
      event: parsed.event,
      matched: 0,
      forwarded: 0,
      deduplicated: true,
    });
  }

  const delivery: CustomEventDelivery = {
    source: route.source,
    event: parsed.event,
    deliveryId,
    occurredAt,
    payload: parsed.payload,
  };

  let extraRules;
  if (deps.cache && subscriptions.registrants.length) {
    try {
      const all = await deps.cache.loadAll();
      extraRules = registeredRecordsToCustomEventRules(all, route.source);
    } catch (err) {
      console.error(err);
      return jsonResponse(500, { error: "subscription load error" });
    }
  }

  try {
    const result = await processCustomEvent(delivery, {
      config: deps.config,
      resolveSecret: deps.resolveSecret,
      extraRules,
      registeredForwardHealth:
        deps.subscriptionStore && deps.cache
          ? {
              store: deps.subscriptionStore,
              subscriptions,
              invalidateCache: () => deps.cache!.invalidate(),
            }
          : undefined,
    });
    console.log(
      JSON.stringify({
        kind: "custom_event",
        deliveryId,
        source: route.source,
        event: parsed.event,
        matchedRules: result.matchedRules,
        forwards: result.forwards,
      }),
    );
    const statusCode = result.matchedRules.length > 0 ? 200 : 202;
    return jsonResponse(statusCode, {
      deliveryId,
      source: route.source,
      event: parsed.event,
      matched: result.matchedRules.length,
      forwarded: result.forwards,
    });
  } catch (err) {
    console.error(err);
    return jsonResponse(500, { error: "processing error" });
  }
}