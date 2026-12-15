import yaml from "js-yaml";
import { minimatch } from "minimatch";
import type { AppConfig } from "./types.js";

export function parseConfigYaml(raw: string): AppConfig {
  const parsed = yaml.load(raw) as AppConfig;
  validateConfig(parsed);
  return parsed;
}

function validateConfig(config: AppConfig): void {
  if (!Array.isArray(config.allowlist) || config.allowlist.length === 0) {
    throw new Error("config.allowlist must be a non-empty array");
  }
  if (!config.github?.tokenSecretId) {
    throw new Error("config.github.tokenSecretId is required");
  }
  if (!Array.isArray(config.rules) || config.rules.length === 0) {
    throw new Error("config.rules must be a non-empty array");
  }
  validateSubscriptionsConfig(config.subscriptions);
}

function validateSubscriptionsConfig(
  subscriptions: AppConfig["subscriptions"],
): void {
  if (!subscriptions) {
    return;
  }
  if (
    !Array.isArray(subscriptions.registrants) ||
    subscriptions.registrants.length === 0
  ) {
    throw new Error(
      "config.subscriptions.registrants must be a non-empty array when subscriptions are enabled",
    );
  }
  for (const r of subscriptions.registrants) {
    if (!r.id) {
      throw new Error("each subscriptions.registrant requires id");
    }
    if (!r.keySecretId && !r.keyHash) {
      throw new Error(
        `registrant ${r.id} requires keySecretId or keyHash`,
      );
    }
    if (
      !Array.isArray(r.allowedLabelPrefixes) ||
      r.allowedLabelPrefixes.length === 0
    ) {
      throw new Error(
        `registrant ${r.id} requires allowedLabelPrefixes`,
      );
    }
  }
}

export function isRepoAllowlisted(
  fullName: string,
  allowlist: string[],
): boolean {
  return allowlist.some((pattern) => minimatch(fullName, pattern, { nocase: true }));
}

export function resolveWebhookSecretId(
  fullName: string,
  webhookSecrets: Record<string, { secretId: string }>,
): string | undefined {
  if (webhookSecrets[fullName]?.secretId) {
    return webhookSecrets[fullName].secretId;
  }
  const [owner] = fullName.split("/");
  if (owner && webhookSecrets[owner]?.secretId) {
    return webhookSecrets[owner].secretId;
  }
  return webhookSecrets["*"]?.secretId;
}