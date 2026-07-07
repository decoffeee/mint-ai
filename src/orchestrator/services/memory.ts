import { sql } from "kysely";
import type { MemoryStore } from "@/shared/executor-context";
import {
  getLastMessages,
  pushMessage,
} from "@/shared/memory/sessionStore";
import type { PropMemorySessionMessage } from "@/shared/memory/sessionStore/memorySession.type";
import {
  getSessionSummary,
  setSessionSummary,
} from "@/shared/memory/sessionSummary";
import { memoryConfig } from "@/shared/memory/config";
import { getRedisClient } from "@/shared/redis/redis";
import { getDb } from "@/db";
import { logger } from "@/shared/logging";

/**
 * Real MemoryStore — Redis is the hot cache (what the reasoning node reads),
 * Postgres is the durable backing (audit trail). Message order matches
 * getLastMessages (newest-first); callers reverse as needed.
 */
export function createMemoryService(): MemoryStore {
  return {
    async getSessionMessages(sessionId, limit) {
      return getLastMessages(sessionId, limit ?? memoryConfig.maxMessages);
    },

    async addSessionMessage(sessionId, message) {
      // Redis cache (authoritative for live reasoning). pushMessage validates
      // the role against the message schema at runtime.
      await pushMessage(sessionId, message as PropMemorySessionMessage);
      // Durable backing (best-effort; never fail the run on an audit-write error).
      try {
        const db = getDb();
        await db
          .insertInto("sessions")
          .values({ id: sessionId })
          .onConflict((oc) =>
            oc.column("id").doUpdateSet({ last_active_at: sql`now()` }),
          )
          .execute();
        await db
          .insertInto("session_messages")
          .values({
            session_id: sessionId,
            role: message.role,
            content: message.content,
          })
          .execute();
      } catch (err) {
        logger.warn(
          { event: "memory.durable_write_failed", sessionId, err },
          "Durable session message write failed (cache still updated)",
        );
      }
    },

    async getSessionSummary(sessionId) {
      const summary = await getSessionSummary(sessionId);
      return summary ?? null;
    },

    async updateSessionSummary(sessionId, delta) {
      // Merge into the existing summary (last write wins per key).
      const existing = (await getSessionSummary(sessionId)) ?? {};
      await setSessionSummary(sessionId, { ...existing, ...delta });
    },

    async clearSession(sessionId) {
      const r = getRedisClient();
      await r.del(`session:${sessionId}:messages`);
      await r.del(`session:${sessionId}:summary`);
    },
  };
}
