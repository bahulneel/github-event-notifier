import fs from "node:fs";
import { terraform } from "./run.mjs";

/**
 * @param {import('./context.mjs').CliContext} ctx
 */
export function writeBackendAndTfvars(ctx) {
  const backend = `bucket       = "${process.env.TF_STATE_BUCKET}"
key          = "${process.env.TF_STATE_KEY}"
region       = "${process.env.AWS_REGION}"
encrypt      = ${process.env.TF_STATE_ENCRYPT || "true"}
use_lockfile = ${process.env.TF_STATE_USE_LOCKFILE || "true"}
`;

  const tfvars = `aws_region                  = "${process.env.AWS_REGION}"
config_ssm_parameter_name   = "${process.env.CONFIG_SSM_PARAMETER_NAME}"
project_name                = "${process.env.PROJECT_NAME}"
log_retention_days          = ${process.env.LOG_RETENTION_DAYS || "14"}
dedupe_ttl_seconds          = ${process.env.DEDUPE_TTL_SECONDS || "604800"}
secrets_manager_name_prefix = "${process.env.SECRETS_MANAGER_NAME_PREFIX || "github-event-notifier/"}"
`;

  if (ctx.dryRun) {
    ctx.log(`[dry-run] would write ${ctx.paths.backendHcl}`);
    ctx.log(`[dry-run] would write ${ctx.paths.tfvars}`);
    return;
  }
  fs.mkdirSync(ctx.paths.workDir, { recursive: true });
  fs.writeFileSync(ctx.paths.backendHcl, backend);
  fs.writeFileSync(ctx.paths.tfvars, tfvars);
  ctx.log(`wrote ${ctx.paths.backendHcl}`);
  ctx.log(`wrote ${ctx.paths.tfvars}`);
}

/**
 * @param {import('./context.mjs').CliContext} ctx
 */
export function terraformInit(ctx) {
  terraform(ctx, [
    "init",
    `-backend-config=${ctx.paths.backendHcl}`,
    "-input=false",
  ]);
}

/**
 * @param {import('./context.mjs').CliContext} ctx
 */
export function terraformPlanApply(ctx) {
  terraform(ctx, [
    "plan",
    `-var-file=${ctx.paths.tfvars}`,
    "-input=false",
    `-out=${ctx.paths.tfPlan}`,
  ]);
  terraform(ctx, ["apply", "-input=false", ctx.paths.tfPlan]);
}

/**
 * @param {import('./context.mjs').CliContext} ctx
 */
export function terraformPlanDestroy(ctx) {
  terraform(ctx, [
    "plan",
    "-destroy",
    `-var-file=${ctx.paths.tfvars}`,
    "-input=false",
  ]);
}

/**
 * @param {import('./context.mjs').CliContext} ctx
 */
export function terraformDestroy(ctx) {
  terraform(ctx, [
    "destroy",
    `-var-file=${ctx.paths.tfvars}`,
    "-input=false",
    "-auto-approve",
  ]);
}

/**
 * @param {import('./context.mjs').CliContext} ctx
 * @param {string} name
 */
export function terraformOutputRaw(ctx, name) {
  if (ctx.dryRun) {
    return `https://example.lambda-url.${process.env.AWS_REGION}.on.aws/`;
  }
  const res = terraform(ctx, ["output", "-raw", name]);
  return (res.stdout || "").trim();
}