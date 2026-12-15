import { spawnSync } from "node:child_process";
import { ensureWorkDir } from "../lib/context.mjs";
import { terraformInit, terraformOutputRaw, writeBackendAndTfvars } from "../lib/terraform-lib.mjs";
import { preflightTools } from "../lib/preflight.mjs";

/**
 * @param {import('../lib/context.mjs').CliContext} ctx
 */
export async function runStatus(ctx) {
  preflightTools(ctx);
  ensureWorkDir(ctx);
  writeBackendAndTfvars(ctx);
  terraformInit(ctx);

  const funcUrl = terraformOutputRaw(ctx, "webhook_function_url");
  const base = funcUrl.replace(/\/$/, "");
  const format = ctx.statusFormat;
  const url =
    format === "text"
      ? `${base}/?format=text`
      : `${base}/?format=json`;

  ctx.log(`function_url: ${funcUrl}`);

  if (ctx.dryRun) {
    ctx.log(`[dry-run] would GET ${url}`);
    return;
  }

  const curl = spawnSync("curl", ["-fsS", url], { encoding: "utf8" });
  if (curl.status !== 0) {
    throw new Error(`status request failed: ${curl.stderr || curl.stdout}`);
  }
  process.stdout.write(curl.stdout);
  if (!curl.stdout.endsWith("\n")) {
    process.stdout.write("\n");
  }
}