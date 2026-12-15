import fs from "node:fs";

/**
 * @param {import('./context.mjs').CliContext} ctx
 */
export function readManifest(ctx) {
  try {
    const raw = fs.readFileSync(ctx.paths.manifest, "utf8");
    return JSON.parse(raw);
  } catch {
    return { secrets: [], webhooks: [] };
  }
}

/**
 * @param {import('./context.mjs').CliContext} ctx
 * @param {{ secrets?: string[], webhooks?: string[] }} data
 */
export function writeManifest(ctx, data) {
  const prev = readManifest(ctx);
  const merged = {
    secrets: [...new Set([...(prev.secrets || []), ...(data.secrets || [])])],
    webhooks: [...new Set([...(prev.webhooks || []), ...(data.webhooks || [])])],
  };
  if (ctx.dryRun) {
    ctx.log(`[dry-run] would write manifest ${ctx.paths.manifest}`);
    return merged;
  }
  fs.mkdirSync(ctx.paths.workDir, { recursive: true });
  fs.writeFileSync(ctx.paths.manifest, `${JSON.stringify(merged, null, 2)}\n`);
  return merged;
}