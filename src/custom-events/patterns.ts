/** Ingress path `{source}` and subscription `source` field. */
export const SOURCE_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** Event name on `POST /events/{source}` (no wildcards). */
export const INGRESS_EVENT_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/;

/** Subscription / rule custom event filter (exact or trailing `.*` prefix wildcard). */
export const SUBSCRIPTION_EVENT_NAME_RE =
  /^[a-z0-9][a-z0-9._*-]{0,127}$/;

export function isValidSourceSlug(source: string): boolean {
  return SOURCE_SLUG_RE.test(source);
}

export function isValidIngressEventName(event: string): boolean {
  return INGRESS_EVENT_NAME_RE.test(event);
}

export function isValidSubscriptionEventName(event: string): boolean {
  if (event === "workflow_run") {
    return true;
  }
  if (!SUBSCRIPTION_EVENT_NAME_RE.test(event)) {
    return false;
  }
  if (!event.includes("*")) {
    return true;
  }
  return event.endsWith(".*") && event.indexOf("*") === event.length - 1;
}

export function customEventNameMatches(
  ruleEvent: string,
  actualEvent: string,
): boolean {
  if (ruleEvent === actualEvent) {
    return true;
  }
  if (ruleEvent.endsWith(".*")) {
    const prefix = ruleEvent.slice(0, -1);
    return actualEvent.startsWith(prefix);
  }
  return false;
}