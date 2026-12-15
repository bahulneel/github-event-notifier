import { spawnSync } from "node:child_process";

export function log(message) {
  process.stdout.write(`${message}\n`);
}

export function run(cmd, args, options = {}) {
  const { dryRun = false, env = {}, cwd, stdio = "inherit" } = options;
  const label = [cmd, ...args].join(" ");
  if (dryRun) {
    log(`[dry-run] ${label}`);
    return { status: 0, stdout: "", stderr: "" };
  }
  const r = spawnSync(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: stdio === "pipe" ? "pipe" : stdio,
    encoding: "utf8",
  });
  if (r.status !== 0) {
    const err = r.stderr || r.stdout || `command failed: ${label}`;
    throw new Error(err);
  }
  return r;
}

export async function confirm(prompt, { assumeYes = false, dryRun = false } = {}) {
  if (assumeYes || dryRun) return true;
  const readline = await import("node:readline");
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(`${prompt} [y/N] `, (ans) => {
      rl.close();
      resolve(/^(y|yes)$/i.test(ans.trim()));
    });
  });
}

export async function confirmTyped(expected, prompt, { assumeYes = false, dryRun = false } = {}) {
  if (assumeYes) return true;
  if (dryRun) return false;
  const readline = await import("node:readline");
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(prompt, (ans) => {
      rl.close();
      resolve(ans.trim() === expected);
    });
  });
}