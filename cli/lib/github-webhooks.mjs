import { spawnSync } from "node:child_process";
import { aws } from "./run.mjs";
import { writeManifest } from "./manifest.mjs";
import { readManifest } from "./manifest.mjs";

/**
 * @param {import('./context.mjs').CliContext} ctx
 * @param {string} baseUrl
 * @param {string[]} repos
 */
export function ensureGithubWebhooks(ctx, baseUrl, repos) {
  const hookUrl = `${baseUrl.replace(/\/$/, "")}/`;
  for (const full of repos) {
    const [owner, repo] = full.split("/");
    if (!owner || !repo) {
      throw new Error(`invalid repo (want owner/repo): ${full}`);
    }
    if (ctx.dryRun) {
      ctx.log(`[dry-run] would ensure GitHub webhook on ${full} -> ${hookUrl}`);
      continue;
    }
    let secret;
    const sm = aws(ctx, [
      "secretsmanager",
      "get-secret-value",
      "--secret-id",
      process.env.GITHUB_WEBHOOK_SECRET_SM_NAME,
      "--query",
      "SecretString",
      "--output",
      "text",
    ]);
    secret = (sm.stdout || "").trim();

    const list = spawnSync(
      "gh",
      [
        "api",
        `repos/${owner}/${repo}/hooks`,
        "--paginate",
        "--jq",
        `.[] | select(.config.url == "${hookUrl}") | .id`,
      ],
      { encoding: "utf8" },
    );
    const hookId = (list.stdout || "").split("\n")[0]?.trim();

    const common = [
      "-f",
      "active=true",
      "-f",
      "events[]=workflow_run",
      `-f`,
      `config[url]=${hookUrl}`,
      "-f",
      "config[content_type]=json",
      "-f",
      "config[insecure_ssl]=0",
      `-f`,
      `config[secret]=${secret}`,
    ];

    if (hookId) {
      ctx.log(`updating GitHub webhook ${hookId} on ${full}`);
      spawnSync(
        "gh",
        ["api", `repos/${owner}/${repo}/hooks/${hookId}`, "-X", "PATCH", ...common],
        { stdio: "inherit" },
      );
    } else {
      ctx.log(`creating GitHub webhook on ${full}`);
      spawnSync(
        "gh",
        ["api", `repos/${owner}/${repo}/hooks`, "-X", "POST", "-f", "name=web", ...common],
        { stdio: "inherit" },
      );
    }
    writeManifest(ctx, { webhooks: [full] });
  }
}

/**
 * @param {import('./context.mjs').CliContext} ctx
 * @param {string} baseUrl
 */
export function deleteManifestWebhooks(ctx, baseUrl) {
  const hookUrl = `${baseUrl.replace(/\/$/, "")}/`;
  const manifest = readManifest(ctx);
  for (const full of manifest.webhooks || []) {
    const [owner, repo] = full.split("/");
    if (!owner || !repo) {
      continue;
    }
    if (ctx.dryRun) {
      ctx.log(`[dry-run] would delete GitHub webhook on ${full}`);
      continue;
    }
    const list = spawnSync(
      "gh",
      [
        "api",
        `repos/${owner}/${repo}/hooks`,
        "--paginate",
        "--jq",
        `.[] | select(.config.url == "${hookUrl}") | .id`,
      ],
      { encoding: "utf8" },
    );
    const hookId = (list.stdout || "").split("\n")[0]?.trim();
    if (hookId) {
      spawnSync(
        "gh",
        ["api", `repos/${owner}/${repo}/hooks/${hookId}`, "-X", "DELETE"],
        { stdio: "inherit" },
      );
      ctx.log(`deleted GitHub webhook ${hookId} on ${full}`);
    }
  }
}