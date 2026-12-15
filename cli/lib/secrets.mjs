import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { aws, awsAllowFail } from "./run.mjs";
import { writeManifest } from "./manifest.mjs";

function secretExists(ctx, name) {
  if (ctx.dryRun) {
    return false;
  }
  const res = awsAllowFail(ctx, [
    "secretsmanager",
    "describe-secret",
    "--secret-id",
    name,
  ]);
  return res.status === 0;
}

function writeArtifact(ctx, relName, body) {
  const file = path.join(ctx.paths.artifactsDir, relName);
  if (ctx.dryRun) {
    ctx.log(`[dry-run] would write artifact ${file} (mode 0600)`);
    return;
  }
  fs.mkdirSync(ctx.paths.artifactsDir, { recursive: true });
  fs.writeFileSync(file, `${body}\n`, { mode: 0o600 });
  ctx.log(`wrote ${file} (mode 0600)`);
}

function createSecret(ctx, name, value, description) {
  if (ctx.dryRun) {
    ctx.log(`[dry-run] would create secret: ${name}`);
    return;
  }
  aws(ctx, [
    "secretsmanager",
    "create-secret",
    "--name",
    name,
    "--secret-string",
    value,
    "--description",
    description,
  ]);
  ctx.log(`created secret: ${name}`);
  writeManifest(ctx, { secrets: [name] });
}

/**
 * @param {import('./context.mjs').CliContext} ctx
 * @param {import('./config.mjs').ReturnType<parseConfigSecrets>} parsed
 * @param {{ placeholdersOnly?: boolean }} [opts]
 */
export function ensureSecretsFromConfig(ctx, parsed, opts = {}) {
  const created = [];

  for (const sid of parsed.webhookSecretIds) {
    if (secretExists(ctx, sid)) {
      ctx.log(`secret already exists: ${sid}`);
      continue;
    }
    const value = randomBytes(32).toString("hex");
    createSecret(ctx, sid, value, "github-event-notifier webhook (CLI setup)");
    writeArtifact(
      ctx,
      `webhook-${sid.split("/").pop()}.txt`,
      `Secret id: ${sid}\n\n${value}\n`,
    );
    created.push(sid);
  }

  for (const sid of parsed.registrantKeySecretIds) {
    if (secretExists(ctx, sid)) {
      ctx.log(`secret already exists: ${sid}`);
      continue;
    }
    const value = randomBytes(32).toString("hex");
    createSecret(
      ctx,
      sid,
      value,
      "github-event-notifier registrant API key (CLI setup)",
    );
    writeArtifact(
      ctx,
      `registrant-${sid.split("/").pop()}-api-key.txt`,
      `Secret id: ${sid}\n\n${value}\n`,
    );
    created.push(sid);
  }

  for (const sid of parsed.forwardSecretIds) {
    if (secretExists(ctx, sid)) {
      ctx.log(`secret already exists: ${sid}`);
      continue;
    }
    const value = randomBytes(32).toString("hex");
    createSecret(ctx, sid, value, "github-event-notifier forward signing (CLI setup)");
    writeArtifact(ctx, `forward-${sid.split("/").pop()}.txt`, `Secret id: ${sid}\n\n${value}\n`);
    created.push(sid);
  }

  if (parsed.githubTokenSecretId) {
    if (secretExists(ctx, parsed.githubTokenSecretId)) {
      ctx.log(`secret already exists: ${parsed.githubTokenSecretId}`);
    } else {
      const value = randomBytes(32).toString("hex");
      createSecret(
        ctx,
        parsed.githubTokenSecretId,
        value,
        "github-event-notifier placeholder — replace with GitHub token",
      );
      const notes = path.join(ctx.paths.artifactsDir, "setup-notes.txt");
      if (!ctx.dryRun) {
        fs.mkdirSync(ctx.paths.artifactsDir, { recursive: true });
        fs.appendFileSync(
          notes,
          `- ${parsed.githubTokenSecretId}: Replace with GitHub PAT or App token (Actions read/write, PR read).\n`,
          { mode: 0o600 },
        );
      }
      created.push(parsed.githubTokenSecretId);
    }
  }

  return created;
}

/**
 * @param {import('./context.mjs').CliContext} ctx
 * @param {string[]} secretIds
 */
export function deleteSecrets(ctx, secretIds) {
  for (const sid of secretIds) {
    if (ctx.dryRun) {
      ctx.log(`[dry-run] would delete secret: ${sid}`);
      continue;
    }
    try {
      aws(ctx, [
        "secretsmanager",
        "delete-secret",
        "--secret-id",
        sid,
        "--force-delete-without-recovery",
      ]);
      ctx.log(`deleted secret: ${sid}`);
    } catch (err) {
      ctx.log(`warn: could not delete secret ${sid}: ${err.message}`);
    }
  }
}