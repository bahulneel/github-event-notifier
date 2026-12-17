#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseGlobalFlags } from "../lib/args.mjs";
import { runSetup } from "../commands/setup.mjs";
import { runDeploy } from "../commands/deploy.mjs";
import { runUpdate } from "../commands/update.mjs";
import { runStatus } from "../commands/status.mjs";
import { runRemove } from "../commands/remove.mjs";

const pkgPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../package.json",
);
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));

function usage() {
  process.stdout.write(`Usage: github-event-notifier <command> [options]

Commands:
  setup    One-time bootstrap (state bucket, secrets, SSM, bundle, terraform apply)
  deploy   Rebuild Lambda bundle and terraform apply
  update   Config/env changes only (SSM, new secrets, terraform apply)
  status   Print service status from GET / (default JSON)
  remove   terraform destroy (keeps state bucket and secrets unless --purge-*)

Global options (all commands):
  --env-file <path>   Env file (default: ./.env)
  --config <path>     SSM config YAML (default: ./config.yaml or CONFIG_FILE_PATH)
  --dry-run           Print actions only
  --help, -h          Show help
  --version, -V       Show version

setup:
  --yes, -y                 Skip confirmations
  --github-webhook <owner/repo>   Register workflow_run webhook (repeatable)

status:
  --format text|json    Default json

remove:
  --yes, -y             Skip typing stack name to confirm
  --purge-state         Delete Terraform state S3 bucket
  --purge-secrets       Delete Secrets Manager secrets referenced in config

Refuses AWS_PROFILE=fme.
`);
}

async function main() {
  const flags = parseGlobalFlags(process.argv.slice(2));

  if (flags.version && !flags.command) {
    process.stdout.write(`${pkg.version}\n`);
    return;
  }

  if (flags.help || !flags.command) {
    usage();
    process.exit(flags.command ? 0 : flags.help ? 0 : 1);
  }

  if (flags.rest.length) {
    throw new Error(`unknown arguments: ${flags.rest.join(" ")}`);
  }

  try {
    switch (flags.command) {
      case "setup":
        await runSetup(flags);
        break;
      case "deploy":
        await runDeploy(flags);
        break;
      case "update":
        await runUpdate(flags);
        break;
      case "status":
        await runStatus(flags);
        break;
      case "remove":
        await runRemove(flags);
        break;
      default:
        throw new Error(`unknown command: ${flags.command}`);
    }
  } catch (err) {
    process.stderr.write(`error: ${err.message}\n`);
    process.exit(1);
  }
}

main();