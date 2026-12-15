import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from "aws-lambda";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import {
  isRepoAllowlisted,
  parseConfigYaml,
  resolveWebhookSecretId,
} from "./config.js";
import { createDynamoDedupeStore } from "./dedupe.js";
import { createGitHubClient } from "./github.js";
import { processWorkflowRun } from "./process.js";
import { createSecretsManagerResolver } from "./secrets.js";
import { verifyGitHubSignature } from "./signature.js";
import type { AppConfig, WorkflowRunEvent } from "./types.js";

const ssm = new SSMClient({});

let cachedConfig: AppConfig | undefined;

async function loadConfig(): Promise<AppConfig> {
  if (cachedConfig) {
    return cachedConfig;
  }
  const paramName = process.env.CONFIG_SSM_PARAMETER;
  if (!paramName) {
    throw new Error("CONFIG_SSM_PARAMETER environment variable is required");
  }
  const out = await ssm.send(
    new GetParameterCommand({ Name: paramName, WithDecryption: true }),
  );
  const value = out.Parameter?.Value;
  if (!value) {
    throw new Error(`SSM parameter ${paramName} is empty`);
  }
  cachedConfig = parseConfigYaml(value);
  return cachedConfig;
}

function response(statusCode: number, body: string): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: { "Content-Type": "text/plain" },
    body,
  };
}

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const deliveryId = event.headers["x-github-delivery"];
  const githubEvent = event.headers["x-github-event"];
  const signature = event.headers["x-hub-signature-256"];
  const rawBody = event.body ?? "";

  if (!deliveryId || !githubEvent) {
    return response(400, "missing GitHub delivery headers");
  }

  if (githubEvent !== "workflow_run") {
    return response(202, "event type ignored");
  }

  let config: AppConfig;
  try {
    config = await loadConfig();
  } catch (err) {
    console.error(err);
    return response(500, "configuration error");
  }

  let payload: WorkflowRunEvent;
  try {
    payload = JSON.parse(
      event.isBase64Encoded
        ? Buffer.from(rawBody, "base64").toString("utf8")
        : rawBody,
    ) as WorkflowRunEvent;
  } catch {
    return response(400, "invalid JSON body");
  }

  const repoName = payload.repository?.full_name;
  if (!repoName) {
    return response(400, "missing repository.full_name");
  }

  if (!isRepoAllowlisted(repoName, config.allowlist)) {
    return response(403, "repository not allowlisted");
  }

  const webhookSecretId = resolveWebhookSecretId(
    repoName,
    config.webhookSecrets,
  );
  if (!webhookSecretId) {
    return response(500, "no webhook secret configured for repository");
  }

  const secrets = createSecretsManagerResolver();
  let webhookSecret: string;
  try {
    webhookSecret = await secrets.getSecretString(webhookSecretId);
  } catch (err) {
    console.error(err);
    return response(500, "webhook secret unavailable");
  }

  const bodyForSig = event.isBase64Encoded
    ? Buffer.from(rawBody, "base64").toString("utf8")
    : rawBody;

  if (!verifyGitHubSignature(bodyForSig, webhookSecret, signature)) {
    return response(401, "invalid signature");
  }

  const tableName = process.env.DEDUPE_TABLE_NAME;
  if (!tableName) {
    return response(500, "DEDUPE_TABLE_NAME not set");
  }

  const ttl =
    config.dedupe?.ttlSeconds ??
    Number(process.env.DEDUPE_TTL_SECONDS ?? "604800");
  const dedupe = createDynamoDedupeStore(tableName);
  const isNew = await dedupe.tryRecordDelivery(deliveryId, ttl);
  if (!isNew) {
    return response(200, "duplicate delivery");
  }

  let token: string;
  try {
    token = await secrets.getSecretString(config.github.tokenSecretId);
  } catch (err) {
    console.error(err);
    return response(500, "github token unavailable");
  }

  const github = createGitHubClient(token);

  try {
    const result = await processWorkflowRun(deliveryId, payload, {
      config,
      github,
      resolveSecret: (id) => secrets.getSecretString(id),
    });
    console.log(
      JSON.stringify({
        deliveryId,
        repo: repoName,
        matchedRules: result.matchedRules,
        forwards: result.forwards,
      }),
    );
    return response(200, "ok");
  } catch (err) {
    console.error(err);
    return response(500, "processing error");
  }
}