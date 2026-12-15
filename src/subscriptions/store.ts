import {
  DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  ScanCommand,
} from "@aws-sdk/lib-dynamodb";
import type { RegisteredSubscriptionRecord, RuleMatchConfig } from "../types.js";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export type SubscriptionStore = {
  put(record: RegisteredSubscriptionRecord): Promise<void>;
  get(label: string): Promise<RegisteredSubscriptionRecord | undefined>;
  delete(label: string): Promise<void>;
  listActive(nowEpochSeconds?: number): Promise<RegisteredSubscriptionRecord[]>;
};

export function createDynamoSubscriptionStore(
  tableName: string,
): SubscriptionStore {
  return {
    async put(record) {
      await ddb.send(
        new PutCommand({
          TableName: tableName,
          Item: record,
        }),
      );
    },
    async get(label) {
      const out = await ddb.send(
        new GetCommand({
          TableName: tableName,
          Key: { label },
        }),
      );
      return out.Item as RegisteredSubscriptionRecord | undefined;
    },
    async delete(label) {
      await ddb.send(
        new DeleteCommand({
          TableName: tableName,
          Key: { label },
        }),
      );
    },
    async listActive(nowEpochSeconds = Math.floor(Date.now() / 1000)) {
      const out = await ddb.send(
        new ScanCommand({
          TableName: tableName,
          FilterExpression: "expiresAt > :now",
          ExpressionAttributeValues: { ":now": nowEpochSeconds },
        }),
      );
      return (out.Items ?? []) as RegisteredSubscriptionRecord[];
    },
  };
}

export function createMemorySubscriptionStore(): SubscriptionStore & {
  dump(): RegisteredSubscriptionRecord[];
} {
  const records = new Map<string, RegisteredSubscriptionRecord>();
  return {
    async put(record) {
      records.set(record.label, { ...record });
    },
    async get(label) {
      return records.get(label);
    },
    async delete(label) {
      records.delete(label);
    },
    async listActive(nowEpochSeconds = Math.floor(Date.now() / 1000)) {
      return [...records.values()].filter((r) => r.expiresAt > nowEpochSeconds);
    },
    dump() {
      return [...records.values()];
    },
  };
}

export function forwardUrlHost(url: string): string | undefined {
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}

export function buildSubscriptionRecord(params: {
  label: string;
  forwardUrl: string;
  forwardSecretId?: string;
  forwardSignatureHeader?: string;
  event: string;
  action: string;
  match?: RuleMatchConfig;
  repos?: string[];
  expiresAt: number;
  registrantId: string;
  registeredAt: number;
  existing?: RegisteredSubscriptionRecord;
}): RegisteredSubscriptionRecord {
  const record: RegisteredSubscriptionRecord = {
    label: params.label,
    forwardUrl: params.forwardUrl,
    forwardSecretId: params.forwardSecretId,
    forwardSignatureHeader: params.forwardSignatureHeader,
    event: params.event,
    action: params.action,
    match: params.match ?? {},
    repos: params.repos,
    expiresAt: params.expiresAt,
    registrantId: params.registrantId,
    registeredAt: params.registeredAt,
  };
  if (params.existing) {
    record.lastReplacedAt = params.registeredAt;
    record.previousForwardUrlHost =
      forwardUrlHost(params.existing.forwardUrl) ?? params.existing.forwardUrl;
    record.previousRegistrantId = params.existing.registrantId;
  }
  return record;
}