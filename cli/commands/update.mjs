import { parseConfigSecrets } from "../lib/config.mjs";
import { ensureWorkDir } from "../lib/context.mjs";
import { ensureSecretsFromConfig } from "../lib/secrets.mjs";
import { uploadConfigToSsm } from "../lib/ssm.mjs";
import {
  terraformInit,
  terraformPlanApply,
  writeBackendAndTfvars,
} from "../lib/terraform-lib.mjs";
import { preflightTools, printAwsAccount, confirmUnlessYes } from "../lib/preflight.mjs";
import { terraformOutputRaw } from "../lib/terraform-lib.mjs";
import { printUrls } from "./setup.mjs";

/**
 * @param {import('../lib/context.mjs').CliContext} ctx
 */
export async function runUpdate(ctx) {
  preflightTools(ctx);
  printAwsAccount(ctx);
  await confirmUnlessYes(ctx, "Update SSM config / secrets / terraform from .env?");

  ensureWorkDir(ctx);
  writeBackendAndTfvars(ctx);

  const parsed = parseConfigSecrets(ctx);
  ensureSecretsFromConfig(ctx, parsed);
  uploadConfigToSsm(ctx);

  terraformInit(ctx);
  terraformPlanApply(ctx);

  const funcUrl = terraformOutputRaw(ctx, "webhook_function_url");
  printUrls(ctx, funcUrl);
  ctx.log("");
  ctx.log("Update complete.");
}