/**
 * npm lifecycle prepare: build Lambda bundle when esbuild is available.
 * Consumers installing from git get a committed dist/handler.mjs; if esbuild
 * is missing (or install used --ignore-scripts), skip when dist already exists.
 */
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distFile = path.join(root, "dist/handler.mjs");
const require = createRequire(import.meta.url);

let hasEsbuild = false;
try {
  require.resolve("esbuild", { paths: [root] });
  hasEsbuild = true;
} catch {
  hasEsbuild = false;
}

if (!hasEsbuild) {
  if (existsSync(distFile)) {
    process.exit(0);
  }
  process.stderr.write(
    "prepare: esbuild is not installed and dist/handler.mjs is missing\n",
  );
  process.exit(1);
}

await import("./bundle.mjs");