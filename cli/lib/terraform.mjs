import fs from "node:fs";
import path from "node:path";
import { getPackageRoot, getConsumerCwd } from "./paths.mjs";
import { run, log } from "./exec.mjs";

export function terraformDir() {
  return path.join(getPackageRoot(), "terraform");
}

export function tfDataDir(consumerCwd) {
  const name = process.env.PROJECT_NAME || "github-event-notifier";
  return path.join(consumerCwd, ".terraform", name);
}

export function consumerTerraformPaths(cwd = getConsumerCwd()) {
  const artifacts = process.env.SETUP_ARTIFACTS_DIR;
  return {
    backendHcl: path.join(artifacts, "backend.hcl"),
    tfvars: path.join(artifacts, "terraform.tfvars"),
    planFile: path.join(artifacts, "tfplan"),
  };
}

function writeConsumerFile(filePath, body, { dryRun }) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(filePath, body, { mode: 0o600 });
  if (dryRun) {
    log(`[dry-run] wrote ${filePath} (mode 0600)`);
  } else {
    log(`wrote ${filePath}`);
  }
}

export function writeBackendHcl({ dryRun }) {
  const { backendHcl } = consumerTerraformPaths();
  const body = `bucket       = "${process.env.TF_STATE_BUCKET}"
key          = "${process.env.TF_STATE_KEY}"
region       = "${process.env.AWS_REGION}"
encrypt      = ${process.env.TF_STATE_ENCRYPT ?? "true"}
use_lockfile = ${process.env.TF_STATE_USE_LOCKFILE ?? "true"}
`;
  writeConsumerFile(backendHcl, body, { dryRun });
  return backendHcl;
}

export function writeTfvars({ dryRun }) {
  const { tfvars } = consumerTerraformPaths();
  const body = `aws_region                = "${process.env.AWS_REGION}"
config_ssm_parameter_name = "${process.env.CONFIG_SSM_PARAMETER_NAME}"
project_name              = "${process.env.PROJECT_NAME}"
log_retention_days        = ${process.env.LOG_RETENTION_DAYS ?? "14"}
dedupe_ttl_seconds        = ${process.env.DEDUPE_TTL_SECONDS ?? "604800"}
secrets_manager_name_prefix = "${process.env.SECRETS_MANAGER_NAME_PREFIX ?? "github-event-notifier/"}"
`;
  writeConsumerFile(tfvars, body, { dryRun });
  return tfvars;
}

export function tfEnv(consumerCwd) {
  return {
    TF_DATA_DIR: tfDataDir(consumerCwd),
    TF_VAR_aws_region: process.env.AWS_REGION,
    TF_VAR_config_ssm_parameter_name: process.env.CONFIG_SSM_PARAMETER_NAME,
  };
}

export function terraformInit({ consumerCwd, backendHcl, dryRun }) {
  const tdir = terraformDir();
  run(
    "terraform",
    ["-chdir=" + tdir, "init", "-backend-config=" + backendHcl, "-input=false"],
    { dryRun, env: tfEnv(consumerCwd), cwd: consumerCwd },
  );
}

export function terraformPlan({ consumerCwd, tfvars, dryRun }) {
  const tdir = terraformDir();
  const { planFile } = consumerTerraformPaths(consumerCwd);
  run(
    "terraform",
    [
      "-chdir=" + tdir,
      "plan",
      "-input=false",
      "-var-file=" + tfvars,
      "-out=" + planFile,
    ],
    { dryRun, env: tfEnv(consumerCwd), cwd: consumerCwd },
  );
}

export function terraformApply({ consumerCwd, dryRun }) {
  const tdir = terraformDir();
  const { planFile } = consumerTerraformPaths(consumerCwd);
  run(
    "terraform",
    ["-chdir=" + tdir, "apply", "-input=false", planFile],
    { dryRun, env: tfEnv(consumerCwd), cwd: consumerCwd },
  );
  if (!dryRun) {
    return run(
      "terraform",
      ["-chdir=" + tdir, "output", "-raw", "webhook_function_url"],
      { env: tfEnv(consumerCwd), cwd: consumerCwd, stdio: "pipe" },
    ).stdout?.trim();
  }
  return `https://example.lambda-url.${process.env.AWS_REGION}.on.aws/`;
}

export function terraformDestroy({ consumerCwd, tfvars, dryRun }) {
  const tdir = terraformDir();
  run(
    "terraform",
    [
      "-chdir=" + tdir,
      "destroy",
      "-input=false",
      "-var-file=" + tfvars,
    ],
    { dryRun, env: tfEnv(consumerCwd), cwd: consumerCwd },
  );
}

export function terraformOutput({ consumerCwd, name }) {
  const tdir = terraformDir();
  return run(
    "terraform",
    ["-chdir=" + tdir, "output", "-raw", name],
    { env: tfEnv(consumerCwd), cwd: consumerCwd, stdio: "pipe" },
  ).stdout?.trim();
}