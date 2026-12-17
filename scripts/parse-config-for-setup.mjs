/**
 * Prints shell-assignable lines for setup.sh (stdout only, no secrets).
 * Usage: eval "$(node scripts/parse-config-for-setup.mjs path/to/config.yaml)"
 */
import { parseConfigSecrets } from "../cli/lib/parse-config.mjs";

const configPath = process.argv[2];
if (!configPath) {
  process.stderr.write("usage: parse-config-for-setup.mjs <config.yaml>\n");
  process.exit(1);
}

const parsed = parseConfigSecrets(configPath);

function emit(name, values) {
  const joined = values.join(" ");
  process.stdout.write(`${name}='${joined.replace(/'/g, "'\\''")}'\n`);
}

emit("PARSED_WEBHOOK_SECRET_IDS", parsed.webhookSecretIds);
emit("PARSED_REGISTRANT_KEY_SECRET_IDS", parsed.registrantKeySecretIds);
emit(
  "PARSED_GITHUB_TOKEN_SECRET_ID",
  parsed.githubTokenSecretId ? [parsed.githubTokenSecretId] : [],
);
emit("PARSED_FORWARD_SECRET_IDS", parsed.forwardSecretIds);