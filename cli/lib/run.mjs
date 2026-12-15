import { spawnSync } from "node:child_process";

/**
 * @param {import('./context.mjs').CliContext} ctx
 * @param {string} cmd
 * @param {string[]} args
 * @param {{ cwd?: string, env?: Record<string, string>, input?: string }} [opts]
 */
export function runCmd(ctx, cmd, args, opts = {}) {
  const line = [cmd, ...args].join(" ");
  if (ctx.dryRun) {
    ctx.log(`[dry-run] ${line}`);
    return { status: 0, stdout: "", stderr: "" };
  }
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
    encoding: "utf8",
    input: opts.input,
    stdio: ["pipe", "pipe", "pipe"],
  });
  if (res.status !== 0) {
    throw new Error(
      `command failed (${res.status}): ${line}\n${res.stderr || res.stdout}`,
    );
  }
  return res;
}

export function aws(ctx, args, opts) {
  const profile = process.env.AWS_PROFILE;
  const base = profile ? ["--profile", profile] : [];
  return runCmd(ctx, "aws", [...base, ...args], opts);
}

/** @returns {{ status: number, stdout: string, stderr: string }} */
export function awsAllowFail(ctx, args, opts) {
  if (ctx.dryRun) {
    const line = ["aws", ...args].join(" ");
    ctx.log(`[dry-run] ${line}`);
    return { status: 0, stdout: "", stderr: "" };
  }
  const profile = process.env.AWS_PROFILE;
  const base = profile ? ["--profile", profile] : [];
  const res = spawnSync("aws", [...base, ...args], {
    cwd: opts?.cwd,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
  return {
    status: res.status ?? 1,
    stdout: res.stdout || "",
    stderr: res.stderr || "",
  };
}

export function terraform(ctx, args, opts = {}) {
  const tfEnv = {
    TF_DATA_DIR: ctx.paths.tfDataDir,
    ...opts.env,
  };
  return runCmd(
    ctx,
    "terraform",
    args,
    { cwd: ctx.paths.terraformModuleDir, env: tfEnv, ...opts },
  );
}