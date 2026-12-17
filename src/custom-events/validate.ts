import {
  isValidIngressEventName,
  isValidSourceSlug,
  isValidSubscriptionEventName,
} from "./patterns.js";
import type { CustomEventFilter } from "../types.js";

export function isPlainJsonObject(
  value: unknown,
): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function validateCustomEventFilter(
  filter: unknown,
): filter is CustomEventFilter {
  if (!isPlainJsonObject(filter)) {
    return false;
  }
  for (const value of Object.values(filter)) {
    const t = typeof value;
    if (t !== "string" && t !== "number" && t !== "boolean") {
      return false;
    }
  }
  return true;
}

export function validateOccurredAt(value: string): boolean {
  const ms = Date.parse(value);
  return !Number.isNaN(ms);
}

export { isValidIngressEventName, isValidSourceSlug, isValidSubscriptionEventName };