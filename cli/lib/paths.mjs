import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Installed package root (contains terraform/, scripts/, dist/). */
export function packageRoot() {
  return path.resolve(__dirname, "../..");
}

export function resolveWorkPaths(consumerCwd, env) {
  const workRel = env.NOTIFIER_WORK_DIR || ".github-event-notifier";
  const workDir = path.resolve(consumerCwd, workRel);
  const artifactsDir = path.resolve(
    consumerCwd,
    env.SETUP_ARTIFACTS_DIR || "./.setup-artifacts",
  );
  return {
    consumerCwd,
    workDir,
    artifactsDir,
    backendHcl: path.join(workDir, "backend.hcl"),
    tfvars: path.join(workDir, "terraform.tfvars"),
    tfDataDir: path.join(workDir, ".terraform"),
    tfPlan: path.join(workDir, "tfplan"),
    manifest: path.join(workDir, "manifest.json"),
    terraformModuleDir: path.join(packageRoot(), "terraform"),
    bundleOutDir: path.join(packageRoot(), "dist"),
    bundleScript: path.join(packageRoot(), "scripts/bundle.mjs"),
    parseConfigScript: path.join(packageRoot(), "scripts/parse-config-for-setup.mjs"),
  };
}

export function resolveConfigPath(consumerCwd, configFlag, envConfigPath) {
  const rel = configFlag || envConfigPath || "config.example.yaml";
  return path.resolve(consumerCwd, rel);
}