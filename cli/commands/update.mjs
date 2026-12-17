import fs from "node:fs";
import { loadProjectEnv, requireNonempty, applyConfigPathOverride } from "../lib/env.mjs";
import { refuseFmeProfile, requireTools } from "../lib/guards.mjs";
import { syncSecretsFromConfig } from "../lib/sync-secrets.mjs";
import { putConfigParameter } from "../lib/ssm.mjs";
import {
  writeBackendHcl,
  writeTfvars,
  terraformInit,
  terraformPlan,
  terraformApply,
} from "../lib/terraform.mjs";
import { confirm, log } from "../lib/exec.mjs";

export async function runUpdate(flags) {
  const { cwd } = loadProjectEnv(flags.envFile);
  applyConfigPathOverride(flags.config);
  refuseFmeProfile();

  requireNonempty([
    "AWS_REGION",
    "PROJECT_NAME",
    "TF_STATE_BUCKET",
    "TF_STATE_KEY",
    "CONFIG_SSM_PARAMETER_NAME",
    "CONFIG_FILE_PATH",
    "SETUP_ARTIFACTS_DIR",
  ]);

  if (!fs.existsSync(process.env.CONFIG_FILE_PATH)) {
    throw new Error(`config file not found: ${process.env.CONFIG_FILE_PATH}`);
  }

  requireTools(["aws", "terraform"]);

  const { dryRun, yes: assumeYes } = flags;

  const backendHcl = writeBackendHcl({ dryRun });
  syncSecretsFromConfig({ dryRun });
  putConfigParameter({ dryRun });
  const tfvars = writeTfvars({ dryRun });

  terraformInit({ consumerCwd: cwd, backendHcl, dryRun });
  terraformPlan({ consumerCwd: cwd, tfvars, dryRun });
  if (!(await confirm("Apply Terraform plan?", { assumeYes, dryRun }))) {
    throw new Error("aborted before terraform apply");
  }
  terraformApply({ consumerCwd: cwd, dryRun });
  log("");
  log("Update complete.");
}