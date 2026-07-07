import type { MetricsCollector } from "@/shared/executor-context";
import { addTokens, getRun } from "@/shared/runState";
import { logger } from "@/shared/logging";

/**
 * Real MetricsCollector. Token usage is persisted to runs.tokens_used (the
 * durable per-run total, enforced by the reasoning node against
 * config.maxTokensPerRun). Other signals are logged; richer metrics land in
 * Phase 5 observability.
 */
export function createMetricsService(): MetricsCollector {
  return {
    recordExecutorSuccess(nodeId, durationMs, metadata) {
      logger.debug(
        { event: "metrics.executor.success", nodeId, durationMs, ...metadata },
        "executor success",
      );
    },
    recordExecutorError(nodeId, errorCode, durationMs, metadata) {
      logger.debug(
        {
          event: "metrics.executor.error",
          nodeId,
          errorCode,
          durationMs,
          ...metadata,
        },
        "executor error",
      );
    },
    recordTokens(runId, tokens) {
      // fire-and-forget durable increment
      void addTokens(runId, tokens.total).catch((err) =>
        logger.warn({ event: "metrics.tokens.failed", runId, err }, "token record failed"),
      );
    },
    async getRunTokenCount(runId) {
      const run = await getRun(runId);
      return run?.tokens_used ?? 0;
    },
    recordToolCall(toolName, durationMs, success, metadata) {
      logger.debug(
        { event: "metrics.tool.call", toolName, durationMs, success, ...metadata },
        "tool call",
      );
    },
    async getQueueDepth() {
      return 0; // BullMQ queue metrics deferred to Phase 5
    },
  };
}
