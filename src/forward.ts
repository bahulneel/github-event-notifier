import { signPayload } from "./signature.js";
import type { ForwardOutcomeConfig, ForwardPayload } from "./types.js";

export type ForwardAttemptResult =
  | { kind: "success"; status: number }
  | {
      kind: "http_error";
      status: number;
      bodySnippet?: string;
      retryAfterHeader?: string | null;
    }
  | { kind: "network_error" };

const BODY_SNIPPET_MAX = 256;

export async function forwardToWebhook(
  payload: ForwardPayload,
  outcome: ForwardOutcomeConfig,
  resolveSecret: (secretId: string) => Promise<string>,
): Promise<ForwardAttemptResult> {
  return forwardJsonToWebhook(payload, outcome, resolveSecret);
}

export async function forwardJsonToWebhook(
  payload: unknown,
  outcome: ForwardOutcomeConfig,
  resolveSecret: (secretId: string) => Promise<string>,
): Promise<ForwardAttemptResult> {
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "github-event-notifier",
  };

  if (outcome.secretId) {
    const secret = await resolveSecret(outcome.secretId);
    const headerName = outcome.signatureHeader ?? "X-Notifier-Signature";
    headers[headerName] = signPayload(body, secret);
  }

  try {
    const res = await fetch(outcome.url, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
    });
    if (res.ok) {
      return { kind: "success", status: res.status };
    }
    const text = await res.text();
    const bodySnippet =
      text.length > 0 ? text.slice(0, BODY_SNIPPET_MAX) : undefined;
    return {
      kind: "http_error",
      status: res.status,
      bodySnippet,
      retryAfterHeader: res.headers.get("retry-after"),
    };
  } catch {
    return { kind: "network_error" };
  }
}

export function forwardAttemptErrorMessage(
  url: string,
  result: ForwardAttemptResult,
): string {
  if (result.kind === "network_error") {
    return `Forward to ${url} failed: network error`;
  }
  return `Forward to ${url} failed: ${result.status}`;
}

export function parseRetryAfterSeconds(
  header: string | null | undefined,
  nowSeconds: number,
  maxCap: number,
): number {
  if (!header?.trim()) {
    return Math.min(60, maxCap);
  }
  const trimmed = header.trim();
  const asNumber = Number(trimmed);
  if (!Number.isNaN(asNumber) && asNumber >= 0) {
    return Math.min(asNumber, maxCap);
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    const delta = Math.ceil(dateMs / 1000) - nowSeconds;
    return Math.min(Math.max(0, delta), maxCap);
  }
  return Math.min(60, maxCap);
}