/**
 * Session-memory limits — the single source of truth.
 *
 * These describe the ACTUAL behavior: how many messages are retained per
 * session in Redis, and for how long. There is no per-workflow "memory policy"
 * engine yet (deferred to Phase 3). The previous per-workflow `memoryLimit`
 * config claimed values like 1000–2000 but was a no-op — the Redis list was
 * always trimmed to 20 — so it has been removed in favor of these honest,
 * process-wide limits.
 *
 * Override via env: MINT_MEMORY_MAX_MESSAGES, MINT_MEMORY_TTL_SECONDS.
 */
export const memoryConfig = {
  /** Max messages retained per session (the Redis list is LTRIMmed to this). */
  maxMessages: Number(process.env.MINT_MEMORY_MAX_MESSAGES ?? 20),
  /** TTL (seconds) for session messages and summary; refreshed on each write. */
  ttlSeconds: Number(process.env.MINT_MEMORY_TTL_SECONDS ?? 3600),
};
