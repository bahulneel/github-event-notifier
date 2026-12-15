import { loadProjectEnv, requireNonempty, applyConfigPathOverride } from "../lib/env.mjs";
import { refuseFmeProfile, requireTools } from "../lib/guards.mjs";
import {
  writeBackendHcl,
  writeTfvars,
  terraformInit,
  terraformOutput,
} from "../lib/terraform.mjs";
import { run } from "../lib/exec.mjs";

export async function runStatus(flags) {
  const { cwd } = loadProjectEnv(flags.envFile);
  applyConfigPathOverride(flags.config);
  refuseFmeProfile();

  requireNonempty([
    "AWS_REGION",
    "PROJECT_NAME",
    "TF_STATE_BUCKET",
    "TF_STATE_KEY",
    "SETUP_ARTIFACTS_DIR",
  ]);

  requireTools(["aws", "terraform", "curl"]);

  const { dryRun } = flags;
  const format = flags.format === "text" ? "text" : "json";

  const backendHcl = writeBackendHcl({ dryRun });
  writeTfvars({ dryRun });
  terraformInit({ consumerCwd: cwd, backendHcl, dryRun });

  let funcUrl;
  if (dryRun) {
    funcUrl = `https://example.lambda-url.${process.env.AWS_REGION}.on.aws/`;
  } else {
    funcUrl = terraformOutput({ consumerCwd: cwd, name: "webhook_function_url" });
  }

  const base = funcUrl.replace(/\/$/, "");
  const url =
    format === "json"
      ? `${base}/?format=json`
      : `${base}/?format=text`;

  if (dryRun) {
    run("curl", ["-sS", url], { dryRun });
    return;
  }

  const r = run("curl", ["-sS", url], { stdio: "pipe" });
  process.stdout.write(r.stdout ?? "");
}