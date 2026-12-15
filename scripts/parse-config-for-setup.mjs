/**
 * Prints shell-assignable lines for setup.sh (stdout only, no secrets).
 * Usage: eval "$(node scripts/parse-config-for-setup.mjs path/to/config.yaml)"
 */
import fs from "node:fs";
import yaml from "js-yaml";

const configPath = process.argv[2];
if (!configPath) {
  process.stderr.write("usage: parse-config-for-setup.mjs <config.yaml>\n");
  process.exit(1);
}

const raw = fs.readFileSync(configPath, "utf8");
const config = yaml.load(raw);

function uniq(list) {
  return [...new Set(list.filter(Boolean))];
}

const webhookIds = uniq(
  Object.values(config.webhookSecrets ?? {}).map((v) => v?.secretId),
);

const registrantIds = uniq(
  (config.subscriptions?.registrants ?? []).map((r) => r?.keySecretId),
);

const githubTokenId = config.github?.tokenSecretId ?? "";

const forwardIds = uniq(
  (config.rules ?? []).flatMap((rule) =>
    (rule.outcomes ?? [])
      .map((o) => o.forward?.secretId)
      .filter(Boolean),
  ),
);

function emit(name, values) {
  const joined = values.join(" ");
  process.stdout.write(`${name}='${joined.replace(/'/g, "'\\''")}'\n`);
}

emit("PARSED_WEBHOOK_SECRET_IDS", webhookIds);
emit("PARSED_REGISTRANT_KEY_SECRET_IDS", registrantIds);
emit("PARSED_GITHUB_TOKEN_SECRET_ID", githubTokenId ? [githubTokenId] : []);
emit("PARSED_FORWARD_SECRET_IDS", forwardIds);