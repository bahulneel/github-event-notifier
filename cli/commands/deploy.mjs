import { ensureWorkDir } from "../lib/context.mjs";
import { buildLambdaBundle } from "../lib/bundle.mjs";
import {
  terraformInit,
  terraformPlanApply,
  writeBackendAndTfvars,
} from "../lib/terraform-lib.mjs";
import { preflightTools, printAwsAccount, confirmUnlessYes } from "../lib/preflight.mjs";
import { printUrls } from "./setup.mjs";
import { terraformOutputRaw } from "../lib/terraform-lib.mjs";

/**
 * @param {import('../lib/context.mjs').CliContext} ctx
 */
export async function runDeploy(ctx) {
  preflightTools(ctx);
  printAwsAccount(ctx);
  await confirmUnlessYes(ctx, "Rebuild Lambda bundle and terraform apply?");

  ensureWorkDir(ctx);
  writeBackendAndTfvars(ctx);
  buildLambdaBundle(ctx);

  terraformInit(ctx);
  terraformPlanApply(ctx);

  const funcUrl = terraformOutputRaw(ctx, "webhook_function_url");
  printUrls(ctx, funcUrl);
  ctx.log("");
  ctx.log("Deploy complete.");
}