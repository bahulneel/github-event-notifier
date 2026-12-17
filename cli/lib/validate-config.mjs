import fs from "node:fs";
import path from "node:path";
import { run } from "./exec.mjs";
import { getPackageRoot } from "./paths.mjs";

const scriptPath = path.join(getPackageRoot(), "dist/validate-config-cli.mjs");

/**
 * @param {string} configPath
 * @param {{ dryRun?: boolean }} [options]
 */
export function validateConsumerConfig(configPath, { dryRun = false } = {}) {
  if (dryRun) {
    return;
  }
  if (!fs.existsSync(configPath)) {
    throw new Error(`config file not found: ${configPath}`);
  }
  run(process.execPath, [scriptPath, configPath], { dryRun });
}