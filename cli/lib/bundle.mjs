import { getPackageRoot } from "./paths.mjs";
import { run } from "./exec.mjs";

export function runBundle({ dryRun }) {
  const root = getPackageRoot();
  run("node", ["scripts/bundle.mjs"], { dryRun, cwd: root });
}