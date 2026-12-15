import { aws } from "./run.mjs";

/**
 * @param {import('./context.mjs').CliContext} ctx
 */
export function uploadConfigToSsm(ctx) {
  if (ctx.dryRun) {
    ctx.log(
      `[dry-run] would put SSM ${process.env.CONFIG_SSM_PARAMETER_NAME} from ${ctx.configPath}`,
    );
    return;
  }
  aws(ctx, [
    "ssm",
    "put-parameter",
    "--name",
    process.env.CONFIG_SSM_PARAMETER_NAME,
    "--type",
    "String",
    "--value",
    `file://${ctx.configPath}`,
    "--overwrite",
  ]);
  ctx.log(`updated SSM parameter: ${process.env.CONFIG_SSM_PARAMETER_NAME}`);
}