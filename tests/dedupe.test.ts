import { describe, expect, it } from "vitest";
import { createMemoryDedupeStore } from "../src/dedupe.js";

describe("delivery dedupe", () => {
  it("allows first delivery and rejects duplicate", async () => {
    const store = createMemoryDedupeStore();
    expect(await store.tryRecordDelivery("abc-123", 3600)).toBe(true);
    expect(await store.tryRecordDelivery("abc-123", 3600)).toBe(false);
    expect(await store.tryRecordDelivery("def-456", 3600)).toBe(true);
  });
});