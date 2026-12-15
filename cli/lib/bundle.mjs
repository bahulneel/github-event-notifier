import { runCmd } from "./run.mjs";
import { packageRoot } from "./paths.mjs";

/**
 * @param {import('./context.mjs').CliContext} ctx
 */
export function buildLambdaBundle(ctx) {
  runCmd(ctx, process.execPath, [`${packageRoot()}/scripts/bundle.mjs`], {
    cwd: packageRoot(),
  });
}