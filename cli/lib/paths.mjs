import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Installed package root (contains package.json, terraform/, scripts/). */
export function getPackageRoot() {
  return path.resolve(__dirname, "../..");
}

/** Consumer project directory (where .env and config.yaml live). */
export function getConsumerCwd() {
  return process.cwd();
}

export function resolveConsumerPath(cwd, maybeRelative) {
  if (!maybeRelative) return maybeRelative;
  return path.isAbsolute(maybeRelative)
    ? maybeRelative
    : path.resolve(cwd, maybeRelative);
}