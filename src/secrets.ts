import {
  GetSecretValueCommand,
  SecretsManagerClient,
} from "@aws-sdk/client-secrets-manager";

const sm = new SecretsManagerClient({});

export type SecretResolver = {
  getSecretString(secretId: string): Promise<string>;
};

export function createSecretsManagerResolver(): SecretResolver {
  const cache = new Map<string, string>();
  return {
    async getSecretString(secretId: string): Promise<string> {
      const cached = cache.get(secretId);
      if (cached !== undefined) {
        return cached;
      }
      const out = await sm.send(
        new GetSecretValueCommand({ SecretId: secretId }),
      );
      const value = out.SecretString ?? "";
      if (!value) {
        throw new Error(`Secret ${secretId} has no SecretString value`);
      }
      cache.set(secretId, value);
      return value;
    },
  };
}

export function createMapSecretResolver(
  values: Record<string, string>,
): SecretResolver {
  return {
    async getSecretString(secretId: string): Promise<string> {
      const v = values[secretId];
      if (v === undefined) {
        throw new Error(`Secret not found in map: ${secretId}`);
      }
      return v;
    },
  };
}