import fs from "node:fs";
import { parseConfigYaml } from "./config.js";

const configPath = process.argv[2];
if (!configPath) {
  process.stderr.write("usage: validate-config.mjs <config.yaml>\n");
  process.exit(1);
}

parseConfigYaml(fs.readFileSync(configPath, "utf8"));