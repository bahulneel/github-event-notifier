#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createContext } from "./lib/context.mjs";
import { runSetup } from "./commands/setup.mjs";
import { runDeploy } from "./commands/deploy.mjs";
import { runUpdate } from "./commands/update.mjs";
import { runStatus } from "./commands/status.mjs";
import { runRemove } from "./commands/remove.mjs";

const pkg = JSON.parse(
  readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../package.json"), "utf8"),
);

const COMMANDS = {
  setup: runSetup,
  deploy: runDeploy,
  update: runUpdate,
  status: runStatus,
  remove: runRemove,
};

function usage() {
  process.stdout.write(`github-event-notifier — provision and operate the Lambda notifier

Usage:
  github-event-notifier [--version] [--help] <command> [options]

Commands:
  setup    First-time bootstrap (state bucket, secrets, SSM, bundle, terraform, optional gh webhooks)
  deploy   Rebuild Lambda bundle and terraform apply
  update   Push config to SSM, new secrets only, terraform apply (no bundle)
  status   Print function URL and fetch GET /?format=json (or --format text)
  remove   terraform destroy (type stack name to confirm, or --yes)

Shared options (all commands):
  --env-file <path>    Env file (default: ./.env in current working directory)
  --config <path>      YAML uploaded to SSM (default: CONFIG_FILE_PATH from .env or config.example.yaml)
  --dry-run            Print planned actions only

  setup also: --yes, --github-webhook owner/repo (repeatable)
  status also: --format json|text (default json)
  remove also: --yes, --purge-state, --purge-secrets

Paths: package files live in the installed module; .env, config, artifacts (.setup-artifacts),
       and terraform plugin data (NOTIFIER_WORK_DIR, default .github-event-notifier) use cwd.

`);
}

/**
 * @param {string[]} argv
 */
function parse(argv) {
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    usage();
    process.exit(0);
  }
  if (argv[0] === "--version" || argv[0] === "-v") {
    process.stdout.write(`${pkg.version}\n`);
    process.exit(0);
  }

  const command = argv[0];
  if (!COMMANDS[command]) {
    process.stderr.write(`unknown command: ${command}\n`);
    usage();
    process.exit(1);
  }

  const opts = {
    command,
    consumerCwd: process.cwd(),
    envFile: ".env",
    configFlag: undefined,
    dryRun: false,
    assumeYes: false,
    githubWebhookRepos: [],
    statusFormat: "json",
    purgeState: false,
    purgeSecrets: false,
  };

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--dry-run":
        opts.dryRun = true;
        break;
      case "--yes":
      case "-y":
        opts.assumeYes = true;
        break;
      case "--env-file":
        opts.envFile = argv[++i];
        break;
      case "--config":
        opts.configFlag = argv[++i];
        break;
      case "--format":
        opts.statusFormat = argv[++i] === "text" ? "text" : "json";
        break;
      case "--github-webhook":
        opts.githubWebhookRepos.push(argv[++i]);
        break;
      case "--purge-state":
        opts.purgeState = true;
        break;
      case "--purge-secrets":
        opts.purgeSecrets = true;
        break;
      case "--help":
      case "-h":
        usage();
        process.exit(0);
        break;
      default:
        process.stderr.write(`unknown option: ${arg}\n`);
        process.exit(1);
    }
  }

  return opts;
}

async function main() {
  const opts = parse(process.argv.slice(2));
  const ctx = createContext(opts);
  const run = COMMANDS[opts.command];
  await run(ctx);
}

main().catch((err) => {
  process.stderr.write(`error: ${err.message}\n`);
  process.exit(1);
});