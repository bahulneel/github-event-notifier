import { createHash, timingSafeEqual } from "node:crypto";
import { effectiveRegistrantPermissions } from "./validation.js";
import type { SubscriptionsConfig, SubscriptionRegistrant } from "../types.js";

export type AuthenticatedRegistrant = {
  registrant: SubscriptionRegistrant;
};

export function hashApiKey(apiKey: string): string {
  return createHash("sha256").update(apiKey, "utf8").digest("hex");
}

function constantTimeEqualUtf8(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) {
    return false;
  }
  try {
    return timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

export function labelMatchesAllowedPrefixes(
  label: string,
  prefixes: string[],
): boolean {
  return prefixes.some((prefix) => label.startsWith(prefix));
}

/**
 * Resolves registrant from API key. Returns null on any failure (single generic 401).
 */
export async function authenticateSubscriptionRequest(
  authorizationHeader: string | undefined,
  apiKeyHeader: string | undefined,
  subscriptions: SubscriptionsConfig,
  resolveSecret: (secretId: string) => Promise<string>,
): Promise<AuthenticatedRegistrant | null> {
  const provided = extractApiKey(authorizationHeader, apiKeyHeader);
  if (!provided) {
    return null;
  }

  for (const registrant of subscriptions.registrants) {
    const matched = await registrantMatchesKey(
      registrant,
      provided,
      resolveSecret,
    );
    if (matched) {
      return { registrant };
    }
  }
  return null;
}

function extractApiKey(
  authorizationHeader: string | undefined,
  apiKeyHeader: string | undefined,
): string | undefined {
  if (apiKeyHeader?.trim()) {
    return apiKeyHeader.trim();
  }
  if (!authorizationHeader?.trim()) {
    return undefined;
  }
  const bearerMatch = /^Bearer\s+(\S+)\s*$/i.exec(authorizationHeader.trim());
  return bearerMatch?.[1];
}

async function registrantMatchesKey(
  registrant: SubscriptionRegistrant,
  providedKey: string,
  resolveSecret: (secretId: string) => Promise<string>,
): Promise<boolean> {
  if (registrant.keyHash) {
    const digest = hashApiKey(providedKey);
    return constantTimeEqualUtf8(digest, registrant.keyHash);
  }
  if (registrant.keySecretId) {
    let expected: string;
    try {
      expected = await resolveSecret(registrant.keySecretId);
    } catch {
      return false;
    }
    return constantTimeEqualUtf8(providedKey, expected.trim());
  }
  return false;
}

export function registrantHasReadPermission(
  registrant: SubscriptionRegistrant,
): boolean {
  return effectiveRegistrantPermissions(registrant).includes("read");
}

export function registrantHasWritePermission(
  registrant: SubscriptionRegistrant,
): boolean {
  return effectiveRegistrantPermissions(registrant).includes("write");
}

/** Whether a write-capable registrant may emit to `{source}` (honors optional writeSources). */
export function registrantMayEmitToSource(
  registrant: SubscriptionRegistrant,
  source: string,
): boolean {
  if (!registrantHasWritePermission(registrant)) {
    return false;
  }
  const allowed = registrant.writeSources;
  if (allowed === undefined) {
    return true;
  }
  return allowed.includes(source);
}

export function registrantMayManageLabel(
  registrant: SubscriptionRegistrant,
  label: string,
): boolean {
  const prefixes = registrant.allowedLabelPrefixes;
  if (!prefixes?.length) {
    return false;
  }
  return labelMatchesAllowedPrefixes(label, prefixes);
}