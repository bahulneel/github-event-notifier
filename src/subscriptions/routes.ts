import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import type {
  AppConfig,
  RegisteredSubscriptionBody,
  RegisteredSubscriptionRecord,
  SubscriptionRegistrant,
} from "../types.js";
import {
  authenticateSubscriptionRequest,
  registrantHasReadPermission,
  registrantMayManageLabel,
} from "./auth.js";
import type { CachedSubscriptionLoader } from "./cache.js";
import {
  buildSubscriptionRecord,
  createDynamoSubscriptionStore,
  type SubscriptionStore,
} from "./store.js";
import {
  isValidSubscriptionLabel,
  mergeSubscriptionPatch,
  normalizeSubscriptionBody,
  normalizedFromRecord,
  parseSubscriptionPatch,
  validateSubscriptionRegistration,
} from "./validation.js";

export type SubscriptionRouteDeps = {
  config: AppConfig;
  store: SubscriptionStore;
  cache: CachedSubscriptionLoader;
  resolveSecret: (secretId: string) => Promise<string>;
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

function unauthorized(): APIGatewayProxyResultV2 {
  return jsonResponse(401, { error: "unauthorized" });
}

function forbidden(message?: string): APIGatewayProxyResultV2 {
  return jsonResponse(403, {
    error: "forbidden",
    ...(message ? { message } : {}),
  });
}

function notFound(): APIGatewayProxyResultV2 {
  return jsonResponse(404, { error: "not found" });
}

function readRawBody(event: APIGatewayProxyEventV2): string {
  const raw = event.body ?? "";
  return event.isBase64Encoded
    ? Buffer.from(raw, "base64").toString("utf8")
    : raw;
}

function parseJsonBody(event: APIGatewayProxyEventV2): unknown | null {
  const text = readRawBody(event);
  if (!text.trim()) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function bodyHasNonForwardOutcomes(body: object): boolean {
  if (!("outcomes" in body) || !Array.isArray(body.outcomes)) {
    return false;
  }
  return body.outcomes.some(
    (o) =>
      typeof o === "object" &&
      o !== null &&
      "action" in o &&
      !("forward" in o),
  );
}

type RouteMatch =
  | { kind: "list"; prefix?: string }
  | { kind: "get"; label: string }
  | { kind: "put"; label: string }
  | { kind: "patch"; label: string }
  | { kind: "delete"; label: string };

export function matchSubscriptionRoute(
  method: string,
  rawPath: string,
  query?: Record<string, string | undefined>,
): RouteMatch | null {
  const path = normalizePath(rawPath);
  if (!path.startsWith("/subscriptions")) {
    return null;
  }
  const rest = path.slice("/subscriptions".length);
  if (rest === "" || rest === "/") {
    if (method === "GET") {
      return { kind: "list", prefix: query?.prefix };
    }
    return null;
  }
  const segments = rest.split("/").filter(Boolean);
  if (segments.length === 1) {
    const label = segments[0];
    if (!label) {
      return null;
    }
    switch (method) {
      case "GET":
        return { kind: "get", label };
      case "PUT":
        return { kind: "put", label };
      case "PATCH":
        return { kind: "patch", label };
      case "DELETE":
        return { kind: "delete", label };
      default:
        return null;
    }
  }
  return null;
}

function normalizePath(rawPath: string): string {
  if (!rawPath || rawPath === "") {
    return "/";
  }
  return rawPath.endsWith("/") && rawPath.length > 1
    ? rawPath.slice(0, -1)
    : rawPath;
}

export async function handleSubscriptionRequest(
  event: APIGatewayProxyEventV2,
  route: RouteMatch,
  deps: SubscriptionRouteDeps,
): Promise<APIGatewayProxyResultV2> {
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
    return unauthorized();
  }
  if (!registrantHasReadPermission(auth.registrant)) {
    return forbidden("registrant key lacks read permission");
  }

  switch (route.kind) {
    case "list":
      return handleList(route.prefix, auth.registrant, deps);
    case "get":
      return handleGet(route.label, auth.registrant, deps);
    case "put":
      return handlePut(event, route.label, auth.registrant, deps);
    case "patch":
      return handlePatch(event, route.label, auth.registrant, deps);
    case "delete":
      return handleDelete(route.label, auth.registrant, deps);
    default: {
      const _exhaustive: never = route;
      return jsonResponse(500, { error: String(_exhaustive) });
    }
  }
}

async function loadManagedSubscription(
  label: string,
  registrant: SubscriptionRegistrant,
  store: SubscriptionStore,
): Promise<RegisteredSubscriptionRecord | "forbidden" | "not_found"> {
  if (!registrantMayManageLabel(registrant, label)) {
    return "forbidden";
  }
  const item = await store.get(label);
  if (!item) {
    return "not_found";
  }
  return item;
}

async function handleList(
  prefix: string | undefined,
  registrant: SubscriptionRegistrant,
  deps: SubscriptionRouteDeps,
): Promise<APIGatewayProxyResultV2> {
  const items = await deps.store.listAll();
  const visible = items.filter(
    (item) =>
      registrantMayManageLabel(registrant, item.label) &&
      (!prefix || item.label.startsWith(prefix)),
  );
  return jsonResponse(
    200,
    visible.map(publicSubscriptionView),
  );
}

async function handleGet(
  label: string,
  registrant: SubscriptionRegistrant,
  deps: SubscriptionRouteDeps,
): Promise<APIGatewayProxyResultV2> {
  const item = await loadManagedSubscription(label, registrant, deps.store);
  if (item === "forbidden") {
    return forbidden();
  }
  if (item === "not_found") {
    return notFound();
  }
  return jsonResponse(200, publicSubscriptionView(item));
}

async function handlePut(
  event: APIGatewayProxyEventV2,
  label: string,
  registrant: SubscriptionRegistrant,
  deps: SubscriptionRouteDeps,
): Promise<APIGatewayProxyResultV2> {
  if (!isValidSubscriptionLabel(label)) {
    return jsonResponse(400, { error: "invalid label" });
  }
  if (!registrantMayManageLabel(registrant, label)) {
    return forbidden();
  }

  const parsed = parseJsonBody(event);
  if (parsed === null || typeof parsed !== "object") {
    return jsonResponse(400, { error: "invalid body" });
  }

  const body = parsed as RegisteredSubscriptionBody & { outcomes?: unknown };
  if (bodyHasNonForwardOutcomes(body)) {
    return jsonResponse(400, { error: "forward-only subscriptions" });
  }

  const normalized = normalizeSubscriptionBody(body);
  if (!normalized) {
    return jsonResponse(400, { error: "invalid body" });
  }

  const subscriptions = deps.config.subscriptions!;
  if (!validateSubscriptionRegistration(deps.config, normalized, subscriptions)) {
    return forbidden();
  }

  const now = Math.floor(Date.now() / 1000);
  const existing = await deps.store.get(label);
  const record = buildSubscriptionRecord({
    label,
    forwardUrl: normalized.forward.url,
    forwardSecretId: normalized.forward.secretId,
    forwardSignatureHeader: normalized.forward.signatureHeader,
    event: normalized.event,
    action: normalized.action,
    match: normalized.match,
    repos: normalized.repos,
    source: normalized.source,
    filter: normalized.filter,
    registrantId: registrant.id,
    registeredAt: now,
    existing: existing ?? undefined,
  });

  await deps.store.put(record);
  deps.cache.invalidate();

  return jsonResponse(200, publicSubscriptionView(record));
}

async function handlePatch(
  event: APIGatewayProxyEventV2,
  label: string,
  registrant: SubscriptionRegistrant,
  deps: SubscriptionRouteDeps,
): Promise<APIGatewayProxyResultV2> {
  const existing = await loadManagedSubscription(label, registrant, deps.store);
  if (existing === "forbidden") {
    return forbidden();
  }
  if (existing === "not_found") {
    return notFound();
  }

  const rawText = readRawBody(event).trim();
  let patch;
  if (!rawText) {
    patch = {};
  } else {
    const parsed = parseJsonBody(event);
    if (parsed === null || typeof parsed !== "object") {
      return jsonResponse(400, { error: "invalid body" });
    }
    if (bodyHasNonForwardOutcomes(parsed)) {
      return jsonResponse(400, { error: "forward-only subscriptions" });
    }
    patch = parseSubscriptionPatch(parsed);
    if (patch === null) {
      return jsonResponse(400, { error: "invalid body" });
    }
  }

  const subscriptions = deps.config.subscriptions!;
  const merged = mergeSubscriptionPatch(existing, patch);
  const normalized = normalizedFromRecord(merged);
  if (!validateSubscriptionRegistration(deps.config, normalized, subscriptions)) {
    return forbidden();
  }

  await deps.store.put(merged);
  deps.cache.invalidate();
  return jsonResponse(200, publicSubscriptionView(merged));
}

async function handleDelete(
  label: string,
  registrant: SubscriptionRegistrant,
  deps: SubscriptionRouteDeps,
): Promise<APIGatewayProxyResultV2> {
  if (!registrantMayManageLabel(registrant, label)) {
    return forbidden();
  }
  await deps.store.delete(label);
  deps.cache.invalidate();
  return { statusCode: 204, body: "" };
}

function publicSubscriptionView(record: RegisteredSubscriptionRecord) {
  return {
    label: record.label,
    forward: {
      url: record.forwardUrl,
      secretId: record.forwardSecretId,
      signatureHeader: record.forwardSignatureHeader,
    },
    event: record.event,
    action: record.action,
    match: record.match,
    repos: record.repos,
    source: record.source,
    filter: record.filter,
    status: record.status,
    consecutiveFailures: record.consecutiveFailures,
    firstFailureAt: record.firstFailureAt,
    lastFailureAt: record.lastFailureAt,
    lastSuccessAt: record.lastSuccessAt,
    streakWorstCategory: record.streakWorstCategory,
    retryAfterUntil: record.retryAfterUntil,
    lastStatus: record.lastStatus,
    lastCategory: record.lastCategory,
    lastActionTaken: record.lastActionTaken,
    disabledReason: record.disabledReason,
    registrantId: record.registrantId,
    registeredAt: record.registeredAt,
    lastReplacedAt: record.lastReplacedAt,
    previousForwardUrlHost: record.previousForwardUrlHost,
    previousRegistrantId: record.previousRegistrantId,
  };
}

export function createSubscriptionRouteDepsFromEnv(
  config: AppConfig,
  resolveSecret: (secretId: string) => Promise<string>,
  cache: CachedSubscriptionLoader,
): SubscriptionRouteDeps | null {
  const tableName = process.env.SUBSCRIPTIONS_TABLE_NAME;
  if (!tableName) {
    return null;
  }
  return {
    config,
    store: createDynamoSubscriptionStore(tableName),
    cache,
    resolveSecret,
  };
}