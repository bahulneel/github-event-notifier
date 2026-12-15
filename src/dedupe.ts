import {
  ConditionalCheckFailedException,
  DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export type DedupeStore = {
  tryRecordDelivery(deliveryId: string, ttlSeconds: number): Promise<boolean>;
};

export function createDynamoDedupeStore(tableName: string): DedupeStore {
  return {
    async tryRecordDelivery(
      deliveryId: string,
      ttlSeconds: number,
    ): Promise<boolean> {
      const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
      try {
        await ddb.send(
          new PutCommand({
            TableName: tableName,
            Item: {
              deliveryId,
              expiresAt,
            },
            ConditionExpression: "attribute_not_exists(deliveryId)",
          }),
        );
        return true;
      } catch (err: unknown) {
        const name =
          err instanceof ConditionalCheckFailedException
            ? err.name
            : err instanceof Error
              ? err.name
              : "";
        if (name === "ConditionalCheckFailedException") {
          return false;
        }
        throw err;
      }
    },
  };
}

/** In-memory dedupe for tests and local runs (not durable across invocations). */
export function createMemoryDedupeStore(): DedupeStore {
  const seen = new Set<string>();
  return {
    async tryRecordDelivery(deliveryId: string): Promise<boolean> {
      if (seen.has(deliveryId)) {
        return false;
      }
      seen.add(deliveryId);
      return true;
    },
  };
}