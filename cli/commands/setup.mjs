import { parseConfigSecrets } from "../lib/config.mjs";
import { ensureWorkDir } from "../lib/context.mjs";
import { bootstrapStateBucket } from "../lib/state-bucket.mjs";
import { buildLambdaBundle } from "../lib/bundle.mjs";
import { ensureSecretsFromConfig } from "../lib/secrets.mjs";
import { uploadConfigToSsm } from "../lib/ssm.mjs";
import {
  terraformInit,
  terraformPlanApply,
  terraformOutputRaw,
  writeBackendAndTfvars,
} from "../lib/terraform-lib.mjs";
import { ensureGithubWebhooks } from "../lib/github-webhooks.mjs";
import {
  confirmUnlessYes,
  preflightTools,
  printAwsAccount,
} from "../lib/preflight.mjs";

/**
 * @param {import('../lib/context.mjs').CliContext} ctx
 */
export async function runSetup(ctx) {
  const webhookRepos = [
    ...(process.env.GITHUB_WEBHOOK_REPOS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    ...ctx.githubWebhookRepos,
  ];

  preflightTools(ctx, { needsGh: webhookRepos.length > 0 });
  printAwsAccount(ctx);
  await confirmUnlessYes(ctx, "Provision github-event-notifier in this account?");

  ensureWorkDir(ctx);
  bootstrapStateBucket(ctx);
  writeBackendAndTfvars(ctx);

  const parsed = parseConfigSecrets(ctx);
  buildLambdaBundle(ctx);
  ensureSecretsFromConfig(ctx, parsed);
  uploadConfigToSsm(ctx);

  terraformInit(ctx);
  terraformPlanApply(ctx);

  const funcUrl = terraformOutputRaw(ctx, "webhook_function_url");
  printUrls(ctx, funcUrl);

  if (webhookRepos.length > 0) {
    await confirmUnlessYes(
      ctx,
      `Register GitHub workflow_run webhooks for: ${webhookRepos.join(" ")}?`,
    );
    ensureGithubWebhooks(ctx, funcUrl, webhookRepos);
  }

  ctx.log("");
  ctx.log("Setup complete.");
}

/**
 * @param {import('../lib/context.mjs').CliContext} ctx
 * @param {string} funcUrl
 */
export function printUrls(ctx, funcUrl) {
  const base = funcUrl.replace(/\/$/, "");
  ctx.log("");
  ctx.log(`Function URL (GitHub webhooks): ${base}/`);
  ctx.log(`Agent prompt:                 ${base}/prompt`);
  ctx.log(`Subscriptions API:            ${base}/subscriptions`);
  ctx.log(`Service status:               ${base}/?format=json`);
}