import fs from "node:fs";
import path from "node:path";
import { run, log } from "./exec.mjs";
import { getSecretValue } from "./secrets.mjs";

const WEBHOOKS_FILE = "github-webhooks-created.txt";

export function recordWebhookRepo(repo) {
  const file = path.join(process.env.SETUP_ARTIFACTS_DIR, WEBHOOKS_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const lines = new Set(
    existing
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean),
  );
  lines.add(repo);
  fs.writeFileSync(file, [...lines].join("\n") + "\n", { mode: 0o600 });
}

export function listCreatedWebhookRepos() {
  const file = path.join(process.env.SETUP_ARTIFACTS_DIR, WEBHOOKS_FILE);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

export function setupGithubWebhook(full, baseUrl, { dryRun }) {
  const [owner, repo] = full.split("/");
  if (!owner || !repo) {
    throw new Error(`invalid repo (want owner/repo): ${full}`);
  }
  const hookUrl = `${baseUrl.replace(/\/$/, "")}/`;
  if (dryRun) {
    log(`[dry-run] would ensure GitHub webhook on ${full} -> ${hookUrl}`);
    return;
  }
  const secret = getSecretValue(process.env.GITHUB_WEBHOOK_SECRET_SM_NAME, {
    dryRun,
  });
  const listJson = run(
    "gh",
    ["api", `repos/${owner}/${repo}/hooks`, "--paginate"],
    { stdio: "pipe" },
  ).stdout;
  const hooks = JSON.parse(listJson || "[]");
  const existing = hooks.find((h) => h.config?.url === hookUrl);
  if (existing?.id) {
    log(`updating GitHub webhook ${existing.id} on ${full}`);
    run(
      "gh",
      [
        "api",
        `repos/${owner}/${repo}/hooks/${existing.id}`,
        "-X",
        "PATCH",
        "-f",
        "active=true",
        "-f",
        "events[]=workflow_run",
        "-f",
        `config[url]=${hookUrl}`,
        "-f",
        "config[content_type]=json",
        "-f",
        "config[insecure_ssl]=0",
        "-f",
        `config[secret]=${secret}`,
      ],
      { stdio: "pipe" },
    );
  } else {
    log(`creating GitHub webhook on ${full}`);
    run(
      "gh",
      [
        "api",
        `repos/${owner}/${repo}/hooks`,
        "-X",
        "POST",
        "-f",
        "name=web",
        "-f",
        "active=true",
        "-f",
        "events[]=workflow_run",
        "-f",
        `config[url]=${hookUrl}`,
        "-f",
        "config[content_type]=json",
        "-f",
        "config[insecure_ssl]=0",
        "-f",
        `config[secret]=${secret}`,
      ],
      { stdio: "pipe" },
    );
  }
  recordWebhookRepo(full);
}

export function deleteGithubWebhook(full, hookUrl, { dryRun }) {
  const [owner, repo] = full.split("/");
  if (!owner || !repo) return;
  if (dryRun) {
    log(`[dry-run] would delete GitHub webhook on ${full} for ${hookUrl}`);
    return;
  }
  const listJson = run(
    "gh",
    ["api", `repos/${owner}/${repo}/hooks`, "--paginate"],
    { stdio: "pipe" },
  ).stdout;
  const hooks = JSON.parse(listJson || "[]");
  const existing = hooks.find((h) => h.config?.url === hookUrl);
  if (!existing?.id) {
    log(`no matching webhook on ${full} (skip)`);
    return;
  }
  log(`deleting GitHub webhook ${existing.id} on ${full}`);
  run(
    "gh",
    ["api", `repos/${owner}/${repo}/hooks/${existing.id}`, "-X", "DELETE"],
    { stdio: "pipe" },
  );
}