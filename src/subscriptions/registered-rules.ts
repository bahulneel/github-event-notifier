import { isSubscriptionForwardable } from "./health.js";
import type { RegisteredSubscriptionRecord, RuleConfig } from "../types.js";
import { subscriptionAppliesToRepo } from "./validation.js";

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
    if (!subscriptionAppliesToRepo(record.repos, repoFullName)) {
      continue;
    }
    rules.push({
      name: `registered:${record.label}`,
      event: record.event,
      action: record.action,
      match: record.match,
      outcomes: [
        {
          forward: {
            url: record.forwardUrl,
            secretId: record.forwardSecretId,
            signatureHeader: record.forwardSignatureHeader,
          },
        },
      ],
    });
  }
  return rules;
}