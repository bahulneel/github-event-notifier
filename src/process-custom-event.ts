import {
  forwardAttemptErrorMessage,
  forwardJsonToWebhook,
} from "./forward.js";
import { isCustomEventRule, ruleMatchesCustomEvent } from "./matcher.js";
import {
  handleRegisteredForwardResult,
  registeredLabelFromRuleName,
  type RegisteredForwardHealthDeps,
} from "./subscriptions/health.js";
import type {
  AppConfig,
  CustomEventDelivery,
  CustomEventForwardPayload,
  RuleConfig,
} from "./types.js";

export type ProcessCustomEventDeps = {
  config: AppConfig;
  resolveSecret: (secretId: string) => Promise<string>;
  extraRules?: RuleConfig[];
  registeredForwardHealth?: RegisteredForwardHealthDeps;
};

export type ProcessCustomEventResult = {
  matchedRules: string[];
  forwards: number;
};

export async function processCustomEvent(
  delivery: CustomEventDelivery,
  deps: ProcessCustomEventDeps,
): Promise<ProcessCustomEventResult> {
  const matchedRules: string[] = [];
  let forwards = 0;

  const applicable = [...deps.config.rules, ...(deps.extraRules ?? [])].filter(
    isCustomEventRule,
  );

  for (const rule of applicable) {
    if (!ruleMatchesCustomEvent(rule, delivery)) {
      continue;
    }
    matchedRules.push(rule.name);
  }

  const forwardedUrls = new Set<string>();

  for (const rule of applicable) {
    if (!matchedRules.includes(rule.name)) {
      continue;
    }
    for (const outcome of rule.outcomes) {
      if (!("forward" in outcome)) {
        continue;
      }
      if (forwardedUrls.has(outcome.forward.url)) {
        continue;
      }
      const meta = rule.subscriptionMeta;
      const payload: CustomEventForwardPayload = {
        schemaVersion: 1,
        kind: "custom_event",
        source: delivery.source,
        event: delivery.event,
        deliveryId: delivery.deliveryId,
        occurredAt: delivery.occurredAt,
        subscription: {
          label: meta?.label ?? registeredLabelFromRuleName(rule.name) ?? rule.name,
          registrant: meta?.registrantId ?? "static",
        },
        payload: delivery.payload,
      };
      const attempt = await forwardJsonToWebhook(
        payload,
        outcome.forward,
        deps.resolveSecret,
      );
      const registeredLabel = registeredLabelFromRuleName(rule.name);
      if (registeredLabel && deps.registeredForwardHealth) {
        await handleRegisteredForwardResult(
          registeredLabel,
          attempt,
          deps.registeredForwardHealth,
        );
        forwardedUrls.add(outcome.forward.url);
        if (attempt.kind === "success") {
          forwards += 1;
        } else {
          console.error(
            forwardAttemptErrorMessage(outcome.forward.url, attempt),
          );
        }
      } else {
        if (attempt.kind !== "success") {
          throw new Error(
            forwardAttemptErrorMessage(outcome.forward.url, attempt),
          );
        }
        forwardedUrls.add(outcome.forward.url);
        forwards += 1;
      }
    }
  }

  return { matchedRules, forwards };
}