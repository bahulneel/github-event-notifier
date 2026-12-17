import fs from "node:fs";
import yaml from "js-yaml";

function uniq(list) {
  return [...new Set(list.filter(Boolean))];
}

/**
 * @param {string} configPath
 */
export function parseConfigSecrets(configPath) {
  const raw = fs.readFileSync(configPath, "utf8");
  const config = yaml.load(raw);

  const webhookSecretIds = uniq(
    Object.values(config.webhookSecrets ?? {}).map((v) => v?.secretId),
  );

  const registrantKeySecretIds = uniq(
    (config.subscriptions?.registrants ?? []).map((r) => r?.keySecretId),
  );

  const githubTokenSecretId = config.github?.tokenSecretId ?? "";

  const forwardSecretIds = uniq(
    (config.rules ?? []).flatMap((rule) =>
      (rule.outcomes ?? []).map((o) => o.forward?.secretId).filter(Boolean),
    ),
  );

  return {
    webhookSecretIds,
    registrantKeySecretIds,
    githubTokenSecretId,
    forwardSecretIds,
  };
}