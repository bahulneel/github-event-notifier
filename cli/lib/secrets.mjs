import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { aws, awsOutput } from "./aws.mjs";
import { log } from "./exec.mjs";

function secretExists(name, { dryRun }) {
  if (dryRun) return false;
  try {
    aws(["secretsmanager", "describe-secret", "--secret-id", name], {
      dryRun: false,
      stdio: "pipe",
    });
    return true;
  } catch {
    return false;
  }
}

function writeArtifact(relName, body, { dryRun }) {
  const dir = process.env.SETUP_ARTIFACTS_DIR;
  const filePath = path.join(dir, relName);
  if (dryRun) {
    log(`[dry-run] would write artifact ${filePath} (mode 0600)`);
    return;
  }
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(filePath, body + "\n", { mode: 0o600 });
  log(`wrote ${filePath} (mode 0600)`);
}

function touchNotes() {
  const notes = path.join(process.env.SETUP_ARTIFACTS_DIR, "setup-notes.txt");
  if (!fs.existsSync(notes)) {
    fs.writeFileSync(notes, "", { mode: 0o600 });
  }
  return notes;
}

export function ensureGeneratedSecret(name, artifactBasename, { dryRun }) {
  if (secretExists(name, { dryRun })) {
    log(`secret already exists: ${name}`);
    return;
  }
  const value = randomBytes(32).toString("hex");
  if (dryRun) {
    log(`[dry-run] would create secret: ${name}`);
    return;
  }
  aws(
    [
      "secretsmanager",
      "create-secret",
      "--name",
      name,
      "--secret-string",
      value,
      "--description",
      "github-event-notifier (created by github-event-notifier CLI)",
    ],
    { dryRun },
  );
  log(`created secret: ${name}`);
  writeArtifact(
    artifactBasename,
    `Secret id: ${name}
Store this value only if you need it outside Secrets Manager; it is also in SM.

${value}
`,
    { dryRun },
  );
}

export function ensureManualSecretPlaceholder(name, note, { dryRun }) {
  if (secretExists(name, { dryRun })) {
    log(`secret already exists: ${name}`);
    return;
  }
  const value = randomBytes(32).toString("hex");
  if (dryRun) {
    log(`[dry-run] would create placeholder secret: ${name}`);
    return;
  }
  aws(
    [
      "secretsmanager",
      "create-secret",
      "--name",
      name,
      "--secret-string",
      value,
      "--description",
      "github-event-notifier placeholder (replace via AWS console/CLI)",
    ],
    { dryRun },
  );
  log(`created placeholder secret: ${name}`);
  const notes = touchNotes();
  fs.appendFileSync(notes, `- ${name}: ${note}\n`, { mode: 0o600 });
}

export function deleteSecret(name, { dryRun }) {
  if (dryRun) {
    log(`[dry-run] would delete secret: ${name}`);
    return;
  }
  if (!secretExists(name, { dryRun: false })) {
    log(`secret not found (skip): ${name}`);
    return;
  }
  aws(
    [
      "secretsmanager",
      "delete-secret",
      "--secret-id",
      name,
      "--force-delete-without-recovery",
    ],
    { dryRun },
  );
  log(`deleted secret: ${name}`);
}

export function getSecretValue(name, { dryRun }) {
  if (dryRun) return "dry-run-placeholder";
  return awsOutput([
    "secretsmanager",
    "get-secret-value",
    "--secret-id",
    name,
    "--query",
    "SecretString",
    "--output",
    "text",
  ]);
}