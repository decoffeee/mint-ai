// src/shared/memory/sessionStore/index.ts

import {
  schemaMemorySessionMessage,
  PropMemorySessionMessage,
} from "@/shared/memory/sessionStore/memorySession.type";
import { getRedisClient } from "@/shared/redis/redis";
import { memoryConfig } from "@/shared/memory/config";

const SESSION_PREFIX = "session:";

function sessionKey(sessionId: string): string {
  return `${SESSION_PREFIX}${sessionId}:messages`;
}

const redis = getRedisClient();

/**
 * Push a message into the session timeline.
 * Oldest entries beyond `maxLen` are trimmed.
 */
export async function pushMessage(
  sessionId: string,
  message: PropMemorySessionMessage,
  maxLen = memoryConfig.maxMessages,
  ttlSec = memoryConfig.ttlSeconds,
): Promise<void> {
  const parsed = schemaMemorySessionMessage.parse(message);
  const key = sessionKey(sessionId);

  await redis.lpush(key, JSON.stringify(parsed));
  await redis.ltrim(key, 0, maxLen - 1);
  await redis.expire(key, ttlSec);
}

/**
 * Get last N messages from the session timeline.
 */
export async function getLastMessages(
  sessionId: string,
  n = memoryConfig.maxMessages,
): Promise<PropMemorySessionMessage[]> {
  const raw = await redis.lrange(sessionKey(sessionId), 0, n - 1);
  return raw.map((m) => schemaMemorySessionMessage.parse(JSON.parse(m)));
}
