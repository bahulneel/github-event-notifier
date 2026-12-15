import { run } from "./exec.mjs";

export function awsArgs(extra) {
  const base = [];
  if (process.env.AWS_PROFILE) {
    base.push("--profile", process.env.AWS_PROFILE);
  }
  if (process.env.AWS_REGION) {
    base.push("--region", process.env.AWS_REGION);
  }
  return [...base, ...extra];
}

export function aws(extraArgs, options = {}) {
  return run("aws", awsArgs(extraArgs), options);
}

export function awsOutput(extraArgs, options = {}) {
  const r = aws(extraArgs, { ...options, stdio: "pipe" });
  return (r.stdout ?? "").trim();
}