import { spawnSync } from "node:child_process";
import { awsAllowFail } from "./run.mjs";
import { createInterface } from "node:readline/promises";

function requireOnPath(cmd) {
  const res = spawnSync("sh", ["-c", `command -v ${cmd}`], { encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(`required command not found: ${cmd}`);
  }
}

/**
 * @param {import('./context.mjs').CliContext} ctx
 * @param {{ needsGh?: boolean }} [opts]
 */
export function preflightTools(ctx, opts = {}) {
  for (const tool of ["aws", "terraform", "node"]) {
    requireOnPath(tool);
  }
  if (opts.needsGh) {
    requireOnPath("gh");
  }
}

/**
 * @param {import('./context.mjs').CliContext} ctx
 */
export function printAwsAccount(ctx) {
  if (ctx.dryRun) {
    ctx.log(
      `[dry-run] would verify AWS credentials (profile ${process.env.AWS_PROFILE})`,
    );
    return;
  }
  const id = awsAllowFail(ctx, ["sts", "get-caller-identity", "--output", "json"]);
  if (id.status !== 0) {
    throw new Error("AWS credentials not available for this profile");
  }
  const parsed = JSON.parse(id.stdout);
  ctx.log(`AWS profile: ${process.env.AWS_PROFILE}`);
  ctx.log(`AWS account: ${parsed.Account}`);
  ctx.log(`AWS ARN:     ${parsed.Arn}`);
}

/**
 * @param {import('./context.mjs').CliContext} ctx
 * @param {string} prompt
 */
export async function confirmUnlessYes(ctx, prompt) {
  if (ctx.assumeYes || ctx.dryRun) {
    return;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ans = await rl.question(`${prompt} [y/N] `);
  rl.close();
  if (!/^y(es)?$/i.test(ans.trim())) {
    throw new Error("aborted by user");
  }
}

/**
 * @param {import('./context.mjs').CliContext} ctx
 */
export async function confirmRemove(ctx) {
  const stack = process.env.PROJECT_NAME || "";
  if (ctx.assumeYes || ctx.dryRun) {
    return;
  }
  ctx.log(`Type the stack name (${stack}) to confirm destroy:`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const typed = await rl.question("> ");
  rl.close();
  if (typed.trim() !== stack) {
    throw new Error("stack name did not match; destroy aborted");
  }
}