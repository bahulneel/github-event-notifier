import { signPayload } from "./signature.js";
import type { ForwardOutcomeConfig, ForwardPayload } from "./types.js";

export async function forwardToWebhook(
  payload: ForwardPayload,
  outcome: ForwardOutcomeConfig,
  resolveSecret: (secretId: string) => Promise<string>,
): Promise<void> {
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

  const res = await fetch(outcome.url, {
    method: "POST",
    headers,
    body,
  });

  if (!res.ok) {
    throw new Error(
      `Forward to ${outcome.url} failed: ${res.status} ${await res.text()}`,
    );
  }
}