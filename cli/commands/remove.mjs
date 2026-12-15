import fs from "node:fs";
import { loadProjectEnv, requireNonempty, applyConfigPathOverride } from "../lib/env.mjs";
import { refuseFmeProfile, requireTools } from "../lib/guards.mjs";
import { parseConfigSecrets } from "../lib/parse-config.mjs";
import { deleteSecret } from "../lib/secrets.mjs";
import { deleteStateBucket } from "../lib/state-bucket.mjs";
import {
  writeBackendHcl,
  writeTfvars,
  terraformInit,
  terraformDestroy,
  terraformOutput,
} from "../lib/terraform.mjs";
import {
  deleteGithubWebhook,
  listCreatedWebhookRepos,
} from "../lib/github-webhooks.mjs";
import { confirmTyped, log } from "../lib/exec.mjs";

export async function runRemove(flags) {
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

  requireTools(["aws", "terraform"]);

  const { dryRun, yes: assumeYes, purgeState, purgeSecrets } = flags;
  const stackName = process.env.PROJECT_NAME;

  if (!assumeYes && !dryRun) {
    const ok = await confirmTyped(
      stackName,
      `Type the stack name (${stackName}) to confirm destroy: `,
      { assumeYes, dryRun },
    );
    if (!ok) {
      throw new Error("destroy not confirmed");
    }
  }

  const backendHcl = writeBackendHcl({ dryRun });
  const tfvars = writeTfvars({ dryRun });
  terraformInit({ consumerCwd: cwd, backendHcl, dryRun });

  let hookUrl;
  if (dryRun) {
    log("[dry-run] would run: terraform destroy");
    hookUrl = `https://example.lambda-url.${process.env.AWS_REGION}.on.aws/`;
  } else {
    try {
      const raw = terraformOutput({ consumerCwd: cwd, name: "webhook_function_url" });
      hookUrl = `${raw.replace(/\/$/, "")}/`;
    } catch {
      hookUrl = null;
    }
  }

  terraformDestroy({ consumerCwd: cwd, tfvars, dryRun });

  const repos = listCreatedWebhookRepos();
  if (repos.length && hookUrl) {
    if (fs.existsSync(`${process.env.SETUP_ARTIFACTS_DIR}/github-webhooks-created.txt`)) {
      requireTools(["gh"]);
      for (const repo of repos) {
        deleteGithubWebhook(repo, hookUrl, { dryRun });
      }
    }
  }

  if (purgeSecrets) {
    const configPath = process.env.CONFIG_FILE_PATH;
    const secretIds = new Set();
    if (configPath && fs.existsSync(configPath)) {
      const parsed = parseConfigSecrets(configPath);
      for (const id of [
        ...parsed.webhookSecretIds,
        ...parsed.registrantKeySecretIds,
        ...parsed.forwardSecretIds,
        parsed.githubTokenSecretId,
      ]) {
        if (id) secretIds.add(id);
      }
    }
    if (process.env.GITHUB_WEBHOOK_SECRET_SM_NAME) {
      secretIds.add(process.env.GITHUB_WEBHOOK_SECRET_SM_NAME);
    }
    for (const id of secretIds) {
      deleteSecret(id, { dryRun });
    }
  }

  if (purgeState) {
    deleteStateBucket({ dryRun });
  }

  log("");
  log("Remove complete.");
}