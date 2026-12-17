import { spawnSync } from "node:child_process";

export function refuseFmeProfile() {
  if (process.env.AWS_PROFILE === "fme") {
    throw new Error(
      'refusing to run with AWS profile "fme" (use your personal default profile)',
    );
  }
}

export function requireTools(tools) {
  for (const tool of tools) {
    const r = spawnSync("sh", ["-c", `command -v ${tool}`], {
      stdio: "ignore",
    });
    if (r.status !== 0) {
      throw new Error(`required command not found: ${tool}`);
    }
  }
}