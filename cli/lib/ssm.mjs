import { aws } from "./aws.mjs";
import { log } from "./exec.mjs";

export function putConfigParameter({ dryRun }) {
  const name = process.env.CONFIG_SSM_PARAMETER_NAME;
  const file = process.env.CONFIG_FILE_PATH;
  if (dryRun) {
    log(`[dry-run] would put SSM parameter ${name} from ${file}`);
    return;
  }
  aws(
    [
      "ssm",
      "put-parameter",
      "--name",
      name,
      "--type",
      "String",
      "--value",
      `file://${file}`,
      "--overwrite",
    ],
    { dryRun, stdio: "pipe" },
  );
  log(`updated SSM parameter: ${name}`);
}