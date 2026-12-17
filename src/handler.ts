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
import { createSubscriptionCache } from "./subscriptions/cache.js";
import { registeredRecordsToRules } from "./subscriptions/registered-rules.js";
import {
  createSubscriptionRouteDepsFromEnv,
  handleSubscriptionRequest,
  matchSubscriptionRoute,
} from "./subscriptions/routes.js";
import { handleAgentPromptRequest } from "./prompt/route.js";
import { isPromptRequest } from "./prompt/render.js";
import {
  handleCustomEventIngress,
  matchCustomEventIngressRoute,
} from "./events/route.js";
import {
  handleStatusRequest,
  isStatusRequest,
} from "./status/route.js";
import {
  recordSuccessfulDelivery,
  recordWebhookReceived,
} from "./status/runtime-metrics.js";
import { createDynamoSubscriptionStore } from "./subscriptions/store.js";
import type { AppConfig, WorkflowRunEvent } from "./types.js";

const ssm = new SSMClient({});

let cachedConfig: AppConfig | undefined;

const subscriptionStoreTable = () => process.env.SUBSCRIPTIONS_TABLE_NAME;
let subscriptionCache: ReturnType<typeof createSubscriptionCache> | undefined;
let subscriptionStore: ReturnType<typeof createDynamoSubscriptionStore> | undefined;

function getSubscriptionStore() {
  const table = subscriptionStoreTable();
  if (!table) {
    return undefined;
  }
  subscriptionStore ??= createDynamoSubscriptionStore(table);
  return subscriptionStore;
}

function getSubscriptionCache() {
  const store = getSubscriptionStore();
  if (!store) {
    return undefined;
  }
  subscriptionCache ??= createSubscriptionCache(store);
  return subscriptionCache;
}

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

function httpMethod(event: APIGatewayProxyEventV2): string {
  return event.requestContext.http.method.toUpperCase();
}

function requestPath(event: APIGatewayProxyEventV2): string {
  return event.rawPath || event.requestContext.http.path || "/";
}

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const method = httpMethod(event);
  const path = requestPath(event);

  if (isPromptRequest(method, path)) {
    return handleAgentPromptRequest(event);
  }

  if (isStatusRequest(method, path)) {
    return handleStatusRequest(event, {
      loadConfig,
      subscriptionCache: getSubscriptionCache(),
      subscriptionsTableConfigured: Boolean(subscriptionStoreTable()),
    });
  }

  const customEventRoute = matchCustomEventIngressRoute(method, path);
  if (customEventRoute) {
    const tableName = process.env.DEDUPE_TABLE_NAME;
    if (!tableName) {
      return response(500, "DEDUPE_TABLE_NAME not set");
    }
    let config: AppConfig;
    try {
      config = await loadConfig();
    } catch (err) {
      console.error(err);
      return response(500, "configuration error");
    }
    const secrets = createSecretsManagerResolver();
    const dedupe = createDynamoDedupeStore(tableName);
    return handleCustomEventIngress(event, customEventRoute, {
      config,
      resolveSecret: (id) => secrets.getSecretString(id),
      dedupe,
      cache: getSubscriptionCache(),
      subscriptionStore: getSubscriptionStore(),
    });
  }

  const subRoute = matchSubscriptionRoute(method, path, event.queryStringParameters);
  if (subRoute) {
    let config: AppConfig;
    try {
      config = await loadConfig();
    } catch (err) {
      console.error(err);
      return response(500, "configuration error");
    }

    const secrets = createSecretsManagerResolver();
    const cache = getSubscriptionCache();
    const routeDeps = createSubscriptionRouteDepsFromEnv(
      config,
      (id) => secrets.getSecretString(id),
      cache!,
    );
    if (!routeDeps || !cache) {
      return {
        statusCode: 503,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ error: "subscriptions store not configured" }),
      };
    }
    return handleSubscriptionRequest(event, subRoute, routeDeps);
  }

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

  recordWebhookReceived();

  let token: string;
  try {
    token = await secrets.getSecretString(config.github.tokenSecretId);
  } catch (err) {
    console.error(err);
    return response(500, "github token unavailable");
  }

  const github = createGitHubClient(token);

  let extraRules;
  const cache = getSubscriptionCache();
  if (cache && config.subscriptions?.registrants?.length) {
    try {
      const all = await cache.loadAll();
      extraRules = registeredRecordsToRules(all, repoName);
    } catch (err) {
      console.error(err);
      return response(500, "subscription load error");
    }
  }

  try {
    const subscriptionStore = getSubscriptionStore();
    const result = await processWorkflowRun(deliveryId, payload, {
      config,
      github,
      resolveSecret: (id) => secrets.getSecretString(id),
      extraRules,
      registeredForwardHealth:
        subscriptionStore && cache && config.subscriptions
          ? {
              store: subscriptionStore,
              subscriptions: config.subscriptions,
              invalidateCache: () => cache.invalidate(),
            }
          : undefined,
    });
    console.log(
      JSON.stringify({
        deliveryId,
        repo: repoName,
        matchedRules: result.matchedRules,
        forwards: result.forwards,
      }),
    );
    recordSuccessfulDelivery();
    return response(200, "ok");
  } catch (err) {
    console.error(err);
    return response(500, "processing error");
  }
}