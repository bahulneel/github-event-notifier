import fs from "node:fs";
import { loadProjectEnv, requireNonempty, applyConfigPathOverride } from "../lib/env.mjs";
import { refuseFmeProfile, requireTools } from "../lib/guards.mjs";
import { bootstrapStateBucket } from "../lib/state-bucket.mjs";
import { runBundle } from "../lib/bundle.mjs";
import { syncSecretsFromConfig } from "../lib/sync-secrets.mjs";
import { putConfigParameter } from "../lib/ssm.mjs";
import {
  writeBackendHcl,
  writeTfvars,
  terraformInit,
  terraformPlan,
  terraformApply,
} from "../lib/terraform.mjs";
import {
  setupGithubWebhook,
} from "../lib/github-webhooks.mjs";
import { awsOutput } from "../lib/aws.mjs";
import { confirm, log } from "../lib/exec.mjs";

export async function runSetup(flags) {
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
    "GITHUB_WEBHOOK_SECRET_SM_NAME",
    "SETUP_ARTIFACTS_DIR",
  ]);

  if (!fs.existsSync(process.env.CONFIG_FILE_PATH)) {
    throw new Error(`config file not found: ${process.env.CONFIG_FILE_PATH}`);
  }

  requireTools(["aws", "terraform", "node", "pnpm"]);

  let webhookRepos = [];
  if (process.env.GITHUB_WEBHOOK_REPOS) {
    webhookRepos.push(
      ...process.env.GITHUB_WEBHOOK_REPOS.split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    );
  }
  webhookRepos.push(...flags.githubWebhooks);
  webhookRepos = [...new Set(webhookRepos)];

  if (webhookRepos.length) {
    requireTools(["gh"]);
  }

  const { dryRun, yes: assumeYes } = flags;

  if (dryRun) {
    log(`[dry-run] would verify AWS credentials for profile: ${process.env.AWS_PROFILE}`);
  } else {
    const identity = JSON.parse(
      awsOutput(["sts", "get-caller-identity", "--output", "json"]),
    );
    const account = identity.Account ?? "?";
    const arn = identity.Arn ?? "?";
    log(`AWS profile: ${process.env.AWS_PROFILE}`);
    log(`AWS account: ${account}`);
    log(`AWS ARN:     ${arn}`);
    if (!(await confirm("Provision github-event-notifier in this account?", { assumeYes, dryRun }))) {
      throw new Error("aborted by user");
    }
  }

  fs.mkdirSync(process.env.SETUP_ARTIFACTS_DIR, { recursive: true, mode: 0o700 });

  if (process.env.TF_STATE_USE_LOCKFILE !== "true") {
    log("note: TF_STATE_USE_LOCKFILE is not true; configure a DynamoDB lock table separately if needed");
  }

  bootstrapStateBucket({ dryRun });
  const backendHcl = writeBackendHcl({ dryRun });

  runBundle({ dryRun });
  syncSecretsFromConfig({ dryRun });
  putConfigParameter({ dryRun });
  const tfvars = writeTfvars({ dryRun });

  terraformInit({ consumerCwd: cwd, backendHcl, dryRun });
  terraformPlan({ consumerCwd: cwd, tfvars, dryRun });
  if (!(await confirm("Apply Terraform plan?", { assumeYes, dryRun }))) {
    throw new Error("aborted before terraform apply");
  }
  const funcUrl = terraformApply({ consumerCwd: cwd, dryRun });

  const baseUrl = funcUrl.replace(/\/$/, "");
  log("");
  log(`Function URL (GitHub webhooks): ${baseUrl}/`);
  log(`Agent prompt:                 ${baseUrl}/prompt`);
  log(`Subscriptions API:            ${baseUrl}/subscriptions`);

  const notes = `${process.env.SETUP_ARTIFACTS_DIR}/setup-notes.txt`;
  if (fs.existsSync(notes)) {
    log("");
    log(`Manual follow-ups: ${notes}`);
  }

  if (webhookRepos.length) {
    if (!(await confirm(`Register GitHub workflow_run webhooks for: ${webhookRepos.join(" ")}?`, {
      assumeYes,
      dryRun,
    }))) {
      throw new Error("aborted before GitHub webhooks");
    }
    for (const repo of webhookRepos) {
      setupGithubWebhook(repo, baseUrl, { dryRun });
    }
  }

  log("");
  log("Setup complete.");
}