import fs from "node:fs";
import path from "node:path";
import {
  assertAwsProfileAllowed,
  loadEnvFile,
  requireEnv,
} from "./env.mjs";
import { resolveConfigPath, resolveWorkPaths } from "./paths.mjs";

/**
 * @typedef {object} CliContext
 * @property {boolean} dryRun
 * @property {boolean} assumeYes
 * @property {string} configPath
 * @property {ReturnType<typeof resolveWorkPaths>} paths
 * @property {(msg: string) => void} log
 * @property {string} command
 * @property {string[]} githubWebhookRepos
 * @property {'json'|'text'} statusFormat
 * @property {boolean} purgeState
 * @property {boolean} purgeSecrets
 */

/**
 * @param {{
 *   command: string,
 *   consumerCwd: string,
 *   envFile: string,
 *   configFlag?: string,
 *   dryRun?: boolean,
 *   assumeYes?: boolean,
 *   githubWebhookRepos?: string[],
 *   statusFormat?: 'json'|'text',
 *   purgeState?: boolean,
 *   purgeSecrets?: boolean,
 * }} opts
 * @returns {CliContext}
 */
export function createContext(opts) {
  loadEnvFile(path.resolve(opts.consumerCwd, opts.envFile));
  assertAwsProfileAllowed();

  const configPath = resolveConfigPath(
    opts.consumerCwd,
    opts.configFlag,
    process.env.CONFIG_FILE_PATH,
  );

  if (!fs.existsSync(configPath)) {
    throw new Error(`config file not found: ${configPath}`);
  }

  process.env.CONFIG_FILE_PATH = configPath;

  requireEnv([
    "AWS_REGION",
    "PROJECT_NAME",
    "TF_STATE_BUCKET",
    "TF_STATE_KEY",
    "CONFIG_SSM_PARAMETER_NAME",
    "GITHUB_WEBHOOK_SECRET_SM_NAME",
  ]);

  if (!process.env.SETUP_ARTIFACTS_DIR) {
    process.env.SETUP_ARTIFACTS_DIR = "./.setup-artifacts";
  }

  const paths = resolveWorkPaths(opts.consumerCwd, process.env);

  return {
    command: opts.command,
    dryRun: Boolean(opts.dryRun),
    assumeYes: Boolean(opts.assumeYes),
    configPath,
    paths,
    githubWebhookRepos: opts.githubWebhookRepos ?? [],
    statusFormat: opts.statusFormat ?? "json",
    purgeState: Boolean(opts.purgeState),
    purgeSecrets: Boolean(opts.purgeSecrets),
    log: (msg) => process.stdout.write(`${msg}\n`),
  };
}

export function ensureWorkDir(ctx) {
  if (ctx.dryRun) {
    ctx.log(`[dry-run] would mkdir -p ${ctx.paths.workDir}`);
    return;
  }
  fs.mkdirSync(ctx.paths.workDir, { recursive: true });
  fs.mkdirSync(ctx.paths.artifactsDir, { recursive: true });
  fs.mkdirSync(ctx.paths.tfDataDir, { recursive: true });
  fs.chmodSync(ctx.paths.artifactsDir, 0o700);
}