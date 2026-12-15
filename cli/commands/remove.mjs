import { ensureWorkDir } from "../lib/context.mjs";
import {
  terraformDestroy,
  terraformInit,
  terraformOutputRaw,
  terraformPlanDestroy,
  writeBackendAndTfvars,
} from "../lib/terraform-lib.mjs";
import { preflightTools, printAwsAccount, confirmRemove } from "../lib/preflight.mjs";
import { deleteManifestWebhooks } from "../lib/github-webhooks.mjs";
import { readManifest } from "../lib/manifest.mjs";
import { deleteSecrets } from "../lib/secrets.mjs";
import { purgeStateObject } from "../lib/state-bucket.mjs";

/**
 * @param {import('../lib/context.mjs').CliContext} ctx
 */
export async function runRemove(ctx) {
  preflightTools(ctx);
  printAwsAccount(ctx);

  ensureWorkDir(ctx);
  writeBackendAndTfvars(ctx);
  terraformInit(ctx);

  let funcUrl = "";
  try {
    funcUrl = terraformOutputRaw(ctx, "webhook_function_url");
  } catch {
    funcUrl = "";
  }

  if (ctx.dryRun) {
    terraformPlanDestroy(ctx);
    ctx.log("[dry-run] would terraform destroy (after confirmation)");
    return;
  }

  terraformPlanDestroy(ctx);
  await confirmRemove(ctx);

  if (funcUrl) {
    deleteManifestWebhooks(ctx, funcUrl);
  }

  terraformDestroy(ctx);

  if (ctx.purgeState) {
    purgeStateObject(ctx);
  }

  if (ctx.purgeSecrets) {
    const manifest = readManifest(ctx);
    deleteSecrets(ctx, manifest.secrets || []);
  }

  ctx.log("");
  ctx.log("Remove complete (state bucket and secrets kept unless --purge-*).");
}