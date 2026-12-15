import fs from "node:fs";

/**
 * Load KEY=VALUE file; do not override variables already set in process.env.
 */
export function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`missing env file: ${filePath}`);
  }
  const content = fs.readFileSync(filePath, "utf8");
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const eq = trimmed.indexOf("=");
    if (eq < 1) {
      throw new Error(`invalid line in env file (expected KEY=VALUE): ${line}`);
    }
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      throw new Error(`invalid env key: ${key}`);
    }
    if (process.env[key] === undefined || process.env[key] === "") {
      process.env[key] = val;
    }
  }
}

export function requireEnv(keys) {
  const missing = keys.filter((k) => !process.env[k]?.trim());
  if (missing.length > 0) {
    throw new Error(`missing required setting(s): ${missing.join(", ")}`);
  }
}

export function assertAwsProfileAllowed() {
  const profile = process.env.AWS_PROFILE || "default";
  if (profile === "fme") {
    throw new Error(
      'refusing to run with AWS profile "fme" (use your personal default profile)',
    );
  }
  if (!process.env.AWS_PROFILE) {
    process.env.AWS_PROFILE = "default";
  }
}

export function envSnapshot(keys) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const k of keys) {
    out[k] = process.env[k] ?? "";
  }
  return out;
}