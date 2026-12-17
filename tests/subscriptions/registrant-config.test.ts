import { describe, expect, it } from "vitest";
import { parseConfigYaml } from "../../src/config.js";
import {
  effectiveRegistrantPermissions,
  validateRegistrantConfig,
} from "../../src/subscriptions/validation.js";
import type { SubscriptionRegistrant } from "../../src/types.js";

const baseRegistrant = (): SubscriptionRegistrant => ({
  id: "r1",
  keyHash: "abc",
  allowedLabelPrefixes: ["ci-"],
});

function minimalConfigYaml(registrantYaml: string): string {
  return `
allowlist: ["org/*"]
webhookSecrets:
  "*": { secretId: "s" }
github:
  tokenSecretId: "t"
subscriptions:
  registrants:
${registrantYaml}
rules:
  - name: r
    event: workflow_run
    action: completed
    outcomes:
      - forward: { url: "https://example.com" }
`;
}

describe("registrant config validation", () => {
  it("defaults permissions to read when omitted", () => {
    const r = baseRegistrant();
    validateRegistrantConfig(r);
    expect(effectiveRegistrantPermissions(r)).toEqual(["read"]);
    const config = parseConfigYaml(minimalConfigYaml(`
    - id: r1
      keyHash: abc
      allowedLabelPrefixes: ["ci-"]
`));
    expect(config.subscriptions?.registrants[0]?.permissions).toBeUndefined();
    expect(effectiveRegistrantPermissions(config.subscriptions!.registrants[0]!)).toEqual(
      ["read"],
    );
  });

  it("accepts explicit read, write, and read+write", () => {
    validateRegistrantConfig({
      ...baseRegistrant(),
      permissions: ["read"],
    });
    validateRegistrantConfig({
      id: "w",
      keyHash: "x",
      permissions: ["write"],
    });
    validateRegistrantConfig({
      ...baseRegistrant(),
      permissions: ["read", "write"],
    });
  });

  it("rejects invalid permission values and duplicates", () => {
    expect(() =>
      validateRegistrantConfig({
        ...baseRegistrant(),
        permissions: [],
      }),
    ).toThrow(/non-empty/);
    expect(() =>
      validateRegistrantConfig({
        ...baseRegistrant(),
        permissions: ["admin" as "read"],
      }),
    ).toThrow(/read and write/);
    expect(() =>
      validateRegistrantConfig({
        ...baseRegistrant(),
        permissions: ["read", "read"],
      }),
    ).toThrow(/duplicates/);
  });

  it("validates writeSources only with write permission", () => {
    expect(() =>
      validateRegistrantConfig({
        ...baseRegistrant(),
        writeSources: ["work-graph"],
      }),
    ).toThrow(/writeSources requires write/);
    expect(() =>
      validateRegistrantConfig({
        id: "w",
        keyHash: "x",
        permissions: ["write"],
        writeSources: [],
      }),
    ).toThrow(/non-empty/);
    expect(() =>
      validateRegistrantConfig({
        id: "w",
        keyHash: "x",
        permissions: ["write"],
        writeSources: ["INVALID"],
      }),
    ).toThrow(/valid source slugs/);
    validateRegistrantConfig({
      id: "w",
      keyHash: "x",
      permissions: ["write"],
      writeSources: ["work-graph", "alerts"],
    });
  });

  it("requires allowedLabelPrefixes for read; optional for write-only", () => {
    expect(() =>
      validateRegistrantConfig({
        id: "x",
        keyHash: "h",
        permissions: ["read"],
      }),
    ).toThrow(/allowedLabelPrefixes/);
    validateRegistrantConfig({
      id: "emitter",
      keyHash: "h",
      permissions: ["write"],
    });
    validateRegistrantConfig({
      id: "emitter",
      keyHash: "h",
      permissions: ["write"],
      allowedLabelPrefixes: ["unused-"],
    });
    expect(() =>
      parseConfigYaml(
        minimalConfigYaml(`
    - id: w
      keyHash: abc
      permissions: [write]
`),
      ),
    ).not.toThrow();
    expect(() =>
      parseConfigYaml(
        minimalConfigYaml(`
    - id: w
      keyHash: abc
      permissions: [write]
      allowedLabelPrefixes: []
`),
      ),
    ).not.toThrow();
  });
});