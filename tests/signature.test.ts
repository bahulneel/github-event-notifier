import { describe, expect, it } from "vitest";
import { signPayload, verifyGitHubSignature } from "../src/signature.js";

describe("verifyGitHubSignature", () => {
  const secret = "test-webhook-secret";
  const body = '{"hello":"world"}';

  it("accepts a valid sha256 signature", () => {
    const sig = signPayload(body, secret);
    expect(verifyGitHubSignature(body, secret, sig)).toBe(true);
  });

  it("rejects wrong secret", () => {
    const sig = signPayload(body, secret);
    expect(verifyGitHubSignature(body, "other", sig)).toBe(false);
  });

  it("rejects tampered body", () => {
    const sig = signPayload(body, secret);
    expect(verifyGitHubSignature(body + " ", secret, sig)).toBe(false);
  });

  it("rejects missing or malformed header", () => {
    expect(verifyGitHubSignature(body, secret, undefined)).toBe(false);
    expect(verifyGitHubSignature(body, secret, "sha1=deadbeef")).toBe(false);
  });
});