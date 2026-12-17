import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "./exec.mjs";

const scriptPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../scripts/validate-config.mjs",
);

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
  run(
    process.execPath,
    ["--experimental-strip-types", scriptPath, configPath],
    { dryRun },
  );
}