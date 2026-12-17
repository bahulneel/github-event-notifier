import { isSubscriptionForwardable } from "./health.js";
import type { RegisteredSubscriptionRecord, RuleConfig } from "../types.js";
import {
  isCustomEventSubscription,
  subscriptionAppliesToRepo,
} from "./validation.js";

function recordToRule(record: RegisteredSubscriptionRecord): RuleConfig {
  const base: RuleConfig = {
    name: `registered:${record.label}`,
    event: record.event,
    action: record.action,
    match: record.match,
    subscriptionMeta: {
      label: record.label,
      registrantId: record.registrantId,
    },
    outcomes: [
      {
        forward: {
          url: record.forwardUrl,
          secretId: record.forwardSecretId,
          signatureHeader: record.forwardSignatureHeader,
        },
      },
    ],
  };
  if (isCustomEventSubscription(record.event) && record.source) {
    base.source = record.source;
    base.filter = record.filter;
  }
  return base;
}

export function registeredRecordsToRules(
  records: RegisteredSubscriptionRecord[],
  repoFullName: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): RuleConfig[] {
  const rules: RuleConfig[] = [];
  for (const record of records) {
    if (!isSubscriptionForwardable(record, nowSeconds)) {
      continue;
    }
    if (isCustomEventSubscription(record.event)) {
      continue;
    }
    if (!subscriptionAppliesToRepo(record.repos, repoFullName)) {
      continue;
    }
    rules.push(recordToRule(record));
  }
  return rules;
}

export function registeredRecordsToCustomEventRules(
  records: RegisteredSubscriptionRecord[],
  source: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): RuleConfig[] {
  const rules: RuleConfig[] = [];
  for (const record of records) {
    if (!isSubscriptionForwardable(record, nowSeconds)) {
      continue;
    }
    if (!isCustomEventSubscription(record.event)) {
      continue;
    }
    if (record.source !== source) {
      continue;
    }
    rules.push(recordToRule(record));
  }
  return rules;
}