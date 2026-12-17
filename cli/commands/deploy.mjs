import fs from "node:fs";
import { loadProjectEnv, requireNonempty, applyConfigPathOverride } from "../lib/env.mjs";
import { refuseFmeProfile, requireTools } from "../lib/guards.mjs";
import { runBundle } from "../lib/bundle.mjs";
import {
  writeBackendHcl,
  writeTfvars,
  terraformInit,
  terraformPlan,
  terraformApply,
} from "../lib/terraform.mjs";
import { confirm, log } from "../lib/exec.mjs";

export async function runDeploy(flags) {
  const { cwd } = loadProjectEnv(flags.envFile);
  applyConfigPathOverride(flags.config);
  refuseFmeProfile();

  requireNonempty([
    "AWS_REGION",
    "PROJECT_NAME",
    "TF_STATE_BUCKET",
    "TF_STATE_KEY",
    "CONFIG_SSM_PARAMETER_NAME",
    "SETUP_ARTIFACTS_DIR",
  ]);

  requireTools(["aws", "terraform", "node", "pnpm"]);

  const { dryRun, yes: assumeYes } = flags;

  const backendHcl = writeBackendHcl({ dryRun });
  runBundle({ dryRun });
  const tfvars = writeTfvars({ dryRun });

  terraformInit({ consumerCwd: cwd, backendHcl, dryRun });
  terraformPlan({ consumerCwd: cwd, tfvars, dryRun });
  if (!(await confirm("Apply Terraform plan?", { assumeYes, dryRun }))) {
    throw new Error("aborted before terraform apply");
  }
  const funcUrl = terraformApply({ consumerCwd: cwd, dryRun });
  const baseUrl = funcUrl.replace(/\/$/, "");
  log("");
  log(`Deployed. Function URL: ${baseUrl}/`);
}