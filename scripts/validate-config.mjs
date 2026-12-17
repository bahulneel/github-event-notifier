/**
 * Validate consumer config.yaml using the same rules as the Lambda (src/config.ts).
 * Invoked with Node strip-types so setup/update can fail fast before SSM upload.
 */
import fs from "node:fs";
import { parseConfigYaml } from "../src/config.ts";

const configPath = process.argv[2];
if (!configPath) {
  process.stderr.write("usage: validate-config.mjs <config.yaml>\n");
  process.exit(1);
}

const raw = fs.readFileSync(configPath, "utf8");
parseConfigYaml(raw);