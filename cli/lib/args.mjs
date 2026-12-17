export function parseGlobalFlags(argv) {
  const result = {
    command: null,
    rest: [],
    envFile: "./.env",
    config: null,
    dryRun: false,
    yes: false,
    help: false,
    version: false,
    githubWebhooks: [],
    format: "json",
    purgeState: false,
    purgeSecrets: false,
  };

  const args = [...argv];
  if (args.length && !args[0].startsWith("-")) {
    result.command = args.shift();
  }

  while (args.length) {
    const a = args[0];
    if (a === "--help" || a === "-h") {
      result.help = true;
      args.shift();
      continue;
    }
    if (a === "--version" || a === "-V") {
      result.version = true;
      args.shift();
      continue;
    }
    if (a === "--dry-run") {
      result.dryRun = true;
      args.shift();
      continue;
    }
    if (a === "--yes" || a === "-y") {
      result.yes = true;
      args.shift();
      continue;
    }
    if (a === "--env-file") {
      result.envFile = args[1];
      args.splice(0, 2);
      continue;
    }
    if (a === "--config") {
      result.config = args[1];
      args.splice(0, 2);
      continue;
    }
    if (a === "--github-webhook") {
      result.githubWebhooks.push(args[1]);
      args.splice(0, 2);
      continue;
    }
    if (a === "--format") {
      result.format = args[1];
      args.splice(0, 2);
      continue;
    }
    if (a === "--purge-state") {
      result.purgeState = true;
      args.shift();
      continue;
    }
    if (a === "--purge-secrets") {
      result.purgeSecrets = true;
      args.shift();
      continue;
    }
    result.rest.push(args.shift());
  }

  return result;
}