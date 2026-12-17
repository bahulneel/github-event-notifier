import path from "node:path";
import { parseConfigSecrets } from "./parse-config.mjs";
import { validateConsumerConfig } from "./validate-config.mjs";
import {
  ensureGeneratedSecret,
  ensureManualSecretPlaceholder,
} from "./secrets.mjs";

export function syncSecretsFromConfig({ dryRun }) {
  const configPath = process.env.CONFIG_FILE_PATH;
  validateConsumerConfig(configPath, { dryRun });
  const parsed = parseConfigSecrets(configPath);

  for (const sid of parsed.webhookSecretIds) {
    const base = path.basename(sid);
    ensureGeneratedSecret(sid, `webhook-${base}.txt`, { dryRun });
  }
  for (const sid of parsed.registrantKeySecretIds) {
    const base = path.basename(sid);
    ensureGeneratedSecret(sid, `registrant-${base}-api-key.txt`, { dryRun });
  }
  for (const sid of parsed.forwardSecretIds) {
    ensureGeneratedSecret(sid, `forward-${path.basename(sid)}.txt`, {
      dryRun,
    });
  }
  if (parsed.githubTokenSecretId) {
    ensureManualSecretPlaceholder(
      parsed.githubTokenSecretId,
      "Replace secret value with a GitHub PAT or App installation token (Actions read/write, PR read).",
      { dryRun },
    );
  }
  return parsed;
}