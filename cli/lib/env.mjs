import fs from "node:fs";
import path from "node:path";
import { resolveConsumerPath, getConsumerCwd } from "./paths.mjs";

/**
 * Load KEY=VALUE from file. Shell env wins over file (matches setup.sh).
 */
export function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`missing env file: ${filePath} (copy .env.example to .env)`);
  }
  const text = fs.readFileSync(filePath, "utf8");
  for (const line of text.split(/\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) {
      throw new Error(`invalid line in ${filePath} (expected KEY=VALUE): ${line}`);
    }
    const key = trimmed.slice(0, eq).replace(/\s/g, "");
    if (!key || /[^a-zA-Z0-9_]/.test(key)) {
      throw new Error(`invalid env key in ${filePath}: ${key}`);
    }
    let val = trimmed.slice(eq + 1);
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined || process.env[key] === "") {
      process.env[key] = val;
    }
  }
}

export function requireNonempty(names) {
  const missing = names.filter((n) => !process.env[n]?.trim());
  if (missing.length) {
    throw new Error(`missing required setting(s): ${missing.join(" ")}`);
  }
}

export function applyConfigPathOverride(configFlag) {
  if (configFlag) {
    const cwd = getConsumerCwd();
    process.env.CONFIG_FILE_PATH = resolveConsumerPath(cwd, configFlag);
  }
}

export function normalizeConsumerPaths(cwd) {
  for (const key of ["CONFIG_FILE_PATH", "SETUP_ARTIFACTS_DIR"]) {
    const v = process.env[key];
    if (v && !path.isAbsolute(v)) {
      process.env[key] = path.resolve(cwd, v);
    }
  }
  if (!process.env.SETUP_ARTIFACTS_DIR) {
    process.env.SETUP_ARTIFACTS_DIR = path.resolve(cwd, ".setup-artifacts");
  }
  if (!process.env.CONFIG_FILE_PATH) {
    process.env.CONFIG_FILE_PATH = path.resolve(cwd, "config.yaml");
  }
}

export function loadProjectEnv(envFileFlag) {
  const cwd = getConsumerCwd();
  const envFile = resolveConsumerPath(cwd, envFileFlag ?? "./.env");
  loadEnvFile(envFile);
  if (process.env.AWS_PROFILE === undefined || process.env.AWS_PROFILE === "") {
    process.env.AWS_PROFILE = "default";
  }
  normalizeConsumerPaths(cwd);
  return { cwd, envFile };
}