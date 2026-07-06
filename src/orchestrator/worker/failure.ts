import type { ExecutorError } from "@/shared/executor-context";
import { shouldRetry } from "@/shared/executor-context";

/**
 * Node failure handling — pure decision logic, no I/O.
 *
 * Extracted from the worker so it can be unit-tested without Redis or BullMQ.
 * The worker is a thin adapter: it calls `decideFailure`, emits the returned
 * events, and re-throws the error iff `retry` is true (which is how BullMQ is
 * told to retry).
 */

/** Slim, JSON-safe projection of an ExecutorError for the event stream. */
export type SerializedError = {
  code: string;
  message: string;
  retryable: boolean;
  nodeId?: string;
};

export type FailureEvent = {
  type: "node.failed" | "run.failed";
  data: { nodeId?: string; error: SerializedError };
};

export type FailureDecision = {
  /** True → re-throw so BullMQ retries. False → swallow; the job is terminal. */
  retry: boolean;
  /** Events to emit, in order. */
  events: FailureEvent[];
};

/** Drop non-serializable fields (cause: Error, arbitrary context) for events. */
export function serializeExecutorError(error: ExecutorError): SerializedError {
  return {
    code: error.code,
    message: error.message,
    retryable: shouldRetry(error),
    nodeId: error.nodeId,
  };
}

/**
 * Decide how a node failure should be handled.
 *
 * - `node.failed` is always reported (this attempt failed).
 * - `run.failed` is reported only when the failure is **terminal**: either the
 *   error is non-retryable, or retryable but no attempts remain. This avoids
 *   crying `run.failed` on an attempt that will be retried.
 * - `retry` is true only when the error is retryable AND attempts remain.
 */
export function decideFailure(
  error: ExecutorError,
  ctx: { nodeId?: string; attemptsMade: number; maxAttempts: number },
): FailureDecision {
  const retryable = shouldRetry(error);
  const attemptsRemain = ctx.attemptsMade + 1 < ctx.maxAttempts;
  const retry = retryable && attemptsRemain;

  const serialized = serializeExecutorError(error);
  const events: FailureEvent[] = [
    { type: "node.failed", data: { nodeId: ctx.nodeId, error: serialized } },
  ];
  if (!retry) {
    events.push({
      type: "run.failed",
      data: { nodeId: ctx.nodeId, error: serialized },
    });
  }

  return { retry, events };
}
