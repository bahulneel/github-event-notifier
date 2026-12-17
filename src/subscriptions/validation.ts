import {
  isValidSourceSlug,
  isValidSubscriptionEventName,
} from "../custom-events/patterns.js";
import { validateCustomEventFilter } from "../custom-events/validate.js";
import { freshHealthState } from "./health.js";
import {
  normalizeRepoPatternList,
  subscriptionMatchesRepoPattern,
  validateSubscriptionRepoPatterns,
} from "./repo-patterns.js";
import type {
  AppConfig,
  CustomEventFilter,
  ForwardOutcomeConfig,
  RegistrantPermission,
  RegisteredSubscriptionBody,
  RegisteredSubscriptionPatch,
  RegisteredSubscriptionRecord,
  RuleMatchConfig,
  SubscriptionsConfig,
  SubscriptionRegistrant,
} from "../types.js";

export type NormalizedSubscription = NonNullable<
  ReturnType<typeof normalizeSubscriptionBody>
>;

const LABEL_PATTERN = /^[a-z0-9][a-z0-9-]{0,126}[a-z0-9]$/;

const REGISTRANT_PERMISSIONS = new Set<RegistrantPermission>(["read", "write"]);

/** Effective permissions for a registrant (`["read"]` when `permissions` is omitted). */
export function effectiveRegistrantPermissions(
  registrant: Pick<SubscriptionRegistrant, "permissions">,
): RegistrantPermission[] {
  const raw = registrant.permissions;
  if (raw === undefined) {
    return ["read"];
  }
  return raw;
}

export function validateRegistrantConfig(registrant: SubscriptionRegistrant): void {
  const id = registrant.id || "(unknown)";
  const perms = registrant.permissions;
  if (perms !== undefined) {
    if (!Array.isArray(perms) || perms.length === 0) {
      throw new Error(`registrant ${id} permissions must be a non-empty array`);
    }
    const seen = new Set<RegistrantPermission>();
    for (const p of perms) {
      if (!REGISTRANT_PERMISSIONS.has(p as RegistrantPermission)) {
        throw new Error(
          `registrant ${id} permissions may only include read and write`,
        );
      }
      if (seen.has(p)) {
        throw new Error(`registrant ${id} permissions must not contain duplicates`);
      }
      seen.add(p);
    }
  }

  const effective = effectiveRegistrantPermissions(registrant);
  const hasRead = effective.includes("read");
  const hasWrite = effective.includes("write");

  if (registrant.writeSources !== undefined) {
    if (!hasWrite) {
      throw new Error(`registrant ${id} writeSources requires write permission`);
    }
    if (
      !Array.isArray(registrant.writeSources) ||
      registrant.writeSources.length === 0
    ) {
      throw new Error(
        `registrant ${id} writeSources must be a non-empty array when set`,
      );
    }
    const sources = new Set<string>();
    for (const source of registrant.writeSources) {
      if (typeof source !== "string" || !isValidSourceSlug(source)) {
        throw new Error(
          `registrant ${id} writeSources entries must be valid source slugs`,
        );
      }
      if (sources.has(source)) {
        throw new Error(
          `registrant ${id} writeSources must not contain duplicates`,
        );
      }
      sources.add(source);
    }
  }

  if (hasRead) {
    if (
      !Array.isArray(registrant.allowedLabelPrefixes) ||
      registrant.allowedLabelPrefixes.length === 0
    ) {
      throw new Error(
        `registrant ${id} requires allowedLabelPrefixes when read permission is enabled`,
      );
    }
  } else if (registrant.allowedLabelPrefixes !== undefined) {
    if (!Array.isArray(registrant.allowedLabelPrefixes)) {
      throw new Error(
        `registrant ${id} allowedLabelPrefixes must be an array when set`,
      );
    }
  }
}

export function isValidSubscriptionLabel(label: string): boolean {
  if (label.length < 2 || label.length > 128) {
    return false;
  }
  return LABEL_PATTERN.test(label);
}

export function validateForwardUrl(
  url: string,
  subscriptions: SubscriptionsConfig,
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") {
    return false;
  }
  const allowlist = subscriptions.forwardHostAllowlist;
  if (!allowlist || allowlist.length === 0) {
    return true;
  }
  const host = parsed.hostname.toLowerCase();
  return allowlist.some((pattern) => hostMatchesPattern(host, pattern));
}

function hostMatchesPattern(host: string, pattern: string): boolean {
  const p = pattern.toLowerCase();
  if (p.startsWith("*.")) {
    const suffix = p.slice(1);
    return host.endsWith(suffix) || host === p.slice(2);
  }
  return host === p;
}

export type NormalizedSubscriptionFields = {
  forward: ForwardOutcomeConfig;
  event: string;
  action: string;
  match: RuleMatchConfig;
  repos?: string[];
  source?: string;
  filter?: CustomEventFilter;
};

export function isCustomEventSubscription(event: string): boolean {
  return event !== "workflow_run";
}

export function normalizeSubscriptionBody(
  body: RegisteredSubscriptionBody,
): NormalizedSubscriptionFields | null {
  if (!body.forward?.url || typeof body.forward.url !== "string") {
    return null;
  }
  if (typeof body.event !== "string") {
    return null;
  }
  if (!isValidSubscriptionEventName(body.event)) {
    return null;
  }

  const match = body.match ?? {};
  const forward = {
    url: body.forward.url,
    secretId: body.forward.secretId,
    signatureHeader: body.forward.signatureHeader,
  };

  if (body.event === "workflow_run") {
    if (typeof body.action !== "string") {
      return null;
    }
    if (body.source !== undefined || body.filter !== undefined) {
      return null;
    }
    const repoPatterns = normalizeRepoPatternList(body.repos, body.repoPatterns);
    if (repoPatterns !== undefined) {
      if (
        !Array.isArray(repoPatterns) ||
        repoPatterns.some((r) => typeof r !== "string")
      ) {
        return null;
      }
    }
    return {
      forward,
      event: body.event,
      action: body.action,
      match,
      repos: repoPatterns,
    };
  }

  if (typeof body.source !== "string" || !isValidSourceSlug(body.source)) {
    return null;
  }
  if (body.filter !== undefined && !validateCustomEventFilter(body.filter)) {
    return null;
  }
  if (body.repos !== undefined || body.repoPatterns !== undefined) {
    return null;
  }
  const action = typeof body.action === "string" ? body.action : "";
  return {
    forward,
    event: body.event,
    action,
    match: {},
    source: body.source,
    filter: body.filter,
  };
}

export function subscriptionAppliesToRepo(
  repos: string[] | undefined,
  fullName: string,
): boolean {
  return subscriptionMatchesRepoPattern(repos, fullName);
}

export function validateSubscriptionRegistration(
  config: AppConfig,
  normalized: NormalizedSubscription,
  subscriptions: SubscriptionsConfig,
): boolean {
  if (!validateForwardUrl(normalized.forward.url, subscriptions)) {
    return false;
  }
  if (normalized.event === "workflow_run") {
    return validateSubscriptionRepoPatterns(normalized.repos, config.allowlist);
  }
  if (normalized.source === undefined) {
    return false;
  }
  if (!isValidSourceSlug(normalized.source)) {
    return false;
  }
  if (!isValidSubscriptionEventName(normalized.event)) {
    return false;
  }
  if (normalized.filter !== undefined && !validateCustomEventFilter(normalized.filter)) {
    return false;
  }
  return true;
}

export function normalizedFromRecord(
  record: RegisteredSubscriptionRecord,
): NormalizedSubscription {
  return {
    forward: {
      url: record.forwardUrl,
      secretId: record.forwardSecretId,
      signatureHeader: record.forwardSignatureHeader,
    },
    event: record.event,
    action: record.action,
    match: record.match ?? {},
    repos: record.repos,
    source: record.source,
    filter: record.filter,
  };
}

export function parseSubscriptionPatch(raw: unknown): RegisteredSubscriptionPatch | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const body = raw as Record<string, unknown>;
  if ("expiresInSeconds" in body) {
    return null;
  }
  const patch: RegisteredSubscriptionPatch = {};

  if ("event" in body) {
    if (typeof body.event !== "string") {
      return null;
    }
    patch.event = body.event;
  }
  if ("action" in body) {
    if (typeof body.action !== "string") {
      return null;
    }
    patch.action = body.action;
  }
  if ("match" in body) {
    if (body.match === null || typeof body.match !== "object" || Array.isArray(body.match)) {
      return null;
    }
    patch.match = body.match as RuleMatchConfig;
  }
  const patchPatterns = normalizeRepoPatternList(
    "repos" in body ? (body.repos as string[] | undefined) : undefined,
    "repoPatterns" in body
      ? (body.repoPatterns as string[] | undefined)
      : undefined,
  );
  if ("repos" in body || "repoPatterns" in body) {
    if (
      patchPatterns === undefined ||
      !Array.isArray(patchPatterns) ||
      patchPatterns.some((r) => typeof r !== "string")
    ) {
      return null;
    }
    patch.repos = patchPatterns;
  }
  if ("source" in body) {
    if (typeof body.source !== "string") {
      return null;
    }
    patch.source = body.source;
  }
  if ("filter" in body) {
    if (!validateCustomEventFilter(body.filter)) {
      return null;
    }
    patch.filter = body.filter;
  }
  if ("forward" in body) {
    if (body.forward === null || typeof body.forward !== "object" || Array.isArray(body.forward)) {
      return null;
    }
    const f = body.forward as Record<string, unknown>;
    const forward: Partial<ForwardOutcomeConfig> = {};
    if ("url" in f) {
      if (typeof f.url !== "string") {
        return null;
      }
      forward.url = f.url;
    }
    if ("secretId" in f) {
      if (f.secretId !== undefined && typeof f.secretId !== "string") {
        return null;
      }
      forward.secretId = f.secretId as string | undefined;
    }
    if ("signatureHeader" in f) {
      if (f.signatureHeader !== undefined && typeof f.signatureHeader !== "string") {
        return null;
      }
      forward.signatureHeader = f.signatureHeader as string | undefined;
    }
    patch.forward = forward;
  }

  const allowedTop = new Set([
    "forward",
    "event",
    "action",
    "match",
    "repos",
    "repoPatterns",
    "source",
    "filter",
  ]);
  if (Object.keys(body).some((k) => !allowedTop.has(k))) {
    return null;
  }

  return patch;
}

export function mergeSubscriptionPatch(
  existing: RegisteredSubscriptionRecord,
  patch: RegisteredSubscriptionPatch,
): RegisteredSubscriptionRecord {
  const forwardPatch = patch.forward;
  const forwardUrl = forwardPatch?.url ?? existing.forwardUrl;
  const forwardUrlChanged =
    forwardPatch?.url !== undefined && forwardPatch.url !== existing.forwardUrl;
  const forwardSecretId =
    forwardPatch && "secretId" in forwardPatch
      ? forwardPatch.secretId
      : existing.forwardSecretId;
  const forwardSignatureHeader =
    forwardPatch && "signatureHeader" in forwardPatch
      ? forwardPatch.signatureHeader
      : existing.forwardSignatureHeader;

  const eventName = patch.event ?? existing.event;
  const actionName = patch.action ?? existing.action;
  const match =
    patch.match !== undefined
      ? { ...(existing.match ?? {}), ...patch.match }
      : (existing.match ?? {});
  const repos = patch.repos !== undefined ? patch.repos : existing.repos;
  const source = patch.source !== undefined ? patch.source : existing.source;
  const filter = patch.filter !== undefined ? patch.filter : existing.filter;

  return {
    ...existing,
    forwardUrl,
    forwardSecretId,
    forwardSignatureHeader,
    event: eventName,
    action: actionName,
    match,
    repos,
    source,
    filter,
    ...(forwardUrlChanged ? freshHealthState() : {}),
  };
}