import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { pushMessage, getLastMessages } from "@/shared/memory/sessionStore";
import { memoryConfig } from "@/shared/memory/config";
import { getRedisClient } from "@/shared/redis/redis";

const redis = getRedisClient();
const sessionId = "memcfg-test-session";
const key = `session:${sessionId}:messages`;

describe("memory config drives storage bounds", () => {
  beforeEach(async () => {
    await redis.del(key);
  });

  afterAll(async () => {
    await redis.del(key);
    await redis.quit();
  });

  it("exposes honest defaults (20 messages, 3600s TTL)", () => {
    expect(memoryConfig.maxMessages).toBe(20);
    expect(memoryConfig.ttlSeconds).toBe(3600);
  });

  it("caps the stored list at an explicit maxLen (LTRIM)", async () => {
    for (let i = 0; i < 8; i++) {
      await pushMessage(sessionId, { role: "user", content: `m${i}` }, 3, 3600);
    }
    const msgs = await getLastMessages(sessionId, 100);
    expect(msgs).toHaveLength(3);
    // newest-first: last three pushed were m7, m6, m5
    expect(msgs.map((m) => m.content)).toEqual(["m7", "m6", "m5"]);
  });

  it("applies the explicit ttlSec to the key", async () => {
    await pushMessage(sessionId, { role: "user", content: "hi" }, 20, 120);
    const ttl = await redis.ttl(key);
    // TTL should be set and no greater than what we asked for
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(120);
  });

  it("defaults to memoryConfig when maxLen/ttl are omitted", async () => {
    // Push more than the default cap; only maxMessages should survive.
    for (let i = 0; i < memoryConfig.maxMessages + 5; i++) {
      await pushMessage(sessionId, { role: "user", content: `d${i}` });
    }
    const msgs = await getLastMessages(sessionId, 1000);
    expect(msgs).toHaveLength(memoryConfig.maxMessages);

    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(memoryConfig.ttlSeconds);
  });
});
