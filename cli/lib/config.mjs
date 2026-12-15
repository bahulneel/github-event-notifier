import { spawnSync } from "node:child_process";

/**
 * @param {import('./context.mjs').CliContext} ctx
 */
export function parseConfigSecrets(ctx) {
  const res = spawnSync(
    process.execPath,
    [ctx.paths.parseConfigScript, ctx.configPath],
    { encoding: "utf8" },
  );
  if (res.status !== 0) {
    throw new Error(`parse config failed: ${res.stderr}`);
  }
  /** @type {Record<string, string>} */
  const parsed = {};
  for (const line of res.stdout.split("\n")) {
    const m = /^([A-Z_]+)='(.*)'$/.exec(line);
    if (!m) {
      continue;
    }
    parsed[m[1]] = m[2].replace(/'\\''/g, "'");
  }
  return {
    webhookSecretIds: (parsed.PARSED_WEBHOOK_SECRET_IDS || "")
      .split(" ")
      .filter(Boolean),
    registrantKeySecretIds: (parsed.PARSED_REGISTRANT_KEY_SECRET_IDS || "")
      .split(" ")
      .filter(Boolean),
    githubTokenSecretId: parsed.PARSED_GITHUB_TOKEN_SECRET_ID || "",
    forwardSecretIds: (parsed.PARSED_FORWARD_SECRET_IDS || "")
      .split(" ")
      .filter(Boolean),
  };
}