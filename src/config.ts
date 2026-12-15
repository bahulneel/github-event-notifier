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