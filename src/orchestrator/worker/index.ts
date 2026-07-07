import { Worker } from "bullmq";
import { runsQueue, nodesQueue } from "@/orchestrator/queue";
import { getRedisClient, getBullClient } from "@/shared/redis/redis";
import { logger } from "@/shared/logging";
import { getWorkflow } from "@/workflows";
import { advanceWorkflow } from "@/orchestrator/runner";
import { eventBus } from "@/shared/events/eventBus";
import { executorRegistry } from "@/executors";
import {
  createExecutorContext,
  toExecutorError,
} from "@/shared/executor-context";
import { decideFailure } from "@/orchestrator/worker/failure";
import { isErr } from "@/shared/result";
import type { Executor, RuntimeConfig } from "@/shared/executor-context";
import { envVar } from "@/shared/env";
import { createServices } from "@/orchestrator/services";
import { appendRunEvent } from "@/shared/events/runEvents";
import {
  createRun,
  markRunning,
  initPending,
  markVisited,
  failRun,
  startNode,
  completeNode,
  failNode,
} from "@/shared/runState";
import { serializeExecutorError } from "@/orchestrator/worker/failure";
import { startReconciler, stopReconciler } from "@/orchestrator/reconciler";
import type { Job } from "bullmq";

import "dotenv/config";

// BullMQ workers use a dedicated blocking connection; executors get the app
// command connection via ctx.redis.
const bullConnection = getBullClient();
const appRedis = getRedisClient();

// ? Helper: resolve executor function from hierarchical registry
function resolveExecutor(kind: string): Executor | undefined {
  logger.info(
    {
      event: "executor.resolve",
      kind,
    },
    "Resolving executor",
  );

  const parts = ["nodes", ...kind.split(".")];
  let current: any = executorRegistry;

  for (const part of parts) {
    if (!current[part]) return undefined;
    current = current[part];
  }

  return typeof current === "function" ? current : undefined;
}


// Real service layer (models / memory / metrics / tools), built once.
const services = createServices();

// ? Helper: Create runtime config
function createRuntimeConfig(): RuntimeConfig {
  return {
    nodeEnv: (process.env.NODE_ENV ?? "development") as
      | "development"
      | "staging"
      | "production",
    maxTokensPerRun: Number(envVar("MAX_TOKENS_PER_RUN") ?? 4000),
    maxToolLoops: Number(envVar("MAX_TOOL_ITERATIONS") ?? 3),
    defaultSystemPrompt: undefined,
  };
}

// ? Handler for "runs" queue jobs (orchestration-level).
const runJobHandler = async (job: Job) => {
    const { runId, workflowId, input, sessionId } = job.data;

    logger.info(
      {
        event: "run.initiated",
        runId,
        workflowId,
        sessionId,
      },
      "Workflow initiated",
    );

    // Ensure a durable run row exists (idempotent) — covers every enqueue path,
    // not just POST /v1/runs.
    await createRun({ runId, workflowId, sessionId, input });

    const wf = getWorkflow(workflowId);
    if (!wf) {
      await failRun(runId, { code: "UNKNOWN_WORKFLOW", message: workflowId });
      await appendRunEvent(runId, "run.failed", {
        error: { code: "UNKNOWN_WORKFLOW", message: `Unknown workflow: ${workflowId}` },
      });
      throw new Error(`Unknown workflow: ${workflowId}`);
    }

    const entryNode = wf.nodes.find((n) => n.id === wf.entry);
    if (!entryNode) {
      await failRun(runId, { code: "NO_ENTRY_NODE", message: workflowId });
      await appendRunEvent(runId, "run.failed", {
        error: { code: "NO_ENTRY_NODE", message: `No entry node in workflow: ${workflowId}` },
      });
      throw new Error(`No entry node in workflow: ${workflowId}`);
    }

    // Guard against duplicate delivery (reconciler re-enqueue, at-least-once
    // queue): only the transition queued→running proceeds to start the graph.
    const started = await markRunning(runId);
    if (!started) {
      logger.info(
        { event: "run.already_started", runId, workflowId },
        "Skipping duplicate start-run (run already started)",
      );
      return;
    }
    await appendRunEvent(runId, "run.started", { workflowId });

    // One in-flight node (the entry) and mark it visited (cycle guard).
    await initPending(runId, 1);
    await markVisited(runId, entryNode.id);

    logger.info(
      {
        event: "node.enqueued",
        runId,
        workflowId,
        sessionId,
        nodeId: entryNode.id,
        kind: entryNode.kind,
      },
      "Enqueued entry node",
    );

    await nodesQueue.add(
      "node",
      {
        runId,
        workflowId,
        nodeId: entryNode.id,
        kind: entryNode.kind,
        sessionId,
        input: { ...input },
        config: entryNode.config ?? {},
      },
      { jobId: `${runId}__${entryNode.id}` }, // BullMQ jobIds cannot contain ':'
    );
};

// ? Handler for "nodes" queue jobs (individual node execution).
const nodeJobHandler = async (job: Job) => {
    const {
      runId,
      workflowId,
      sessionId,
      nodeId,
      kind,
      input,
      config = {},
    } = job.data;

    const executor = resolveExecutor(kind);
    if (!executor) throw new Error(`No executor found for kind: ${kind}`);

    const attempt = job.attemptsMade ?? 0;
    await startNode({ runId, nodeId, kind, attempt, input });
    await appendRunEvent(runId, "node.started", { nodeId, kind, attempt });

    // Central failure disposition: persist the node failure, emit node.failed
    // (+ run.failed and mark the run failed when terminal), and record a pending
    // retry to throw once after the try/catch. Recording the retry (rather than
    // throwing inside) prevents a retryable failure being handled twice
    // (throw inside try → caught → handled again). Non-retryable errors leave
    // `retryError` null so BullMQ does NOT retry (Ticket 1.1).
    let retryError: unknown = null;
    const disposeFailure = async (rawError: unknown): Promise<void> => {
      const error = toExecutorError(rawError, nodeId);
      const decision = decideFailure(error, {
        nodeId,
        attemptsMade: attempt,
        maxAttempts: job.opts?.attempts ?? 1,
      });

      logger.error(
        { event: "node.failed", runId, workflowId, sessionId, nodeId, kind, error },
        decision.retry
          ? "Node execution failed (will retry)"
          : "Node execution failed (terminal)",
      );

      await failNode({ runId, nodeId, error: serializeExecutorError(error) });
      for (const ev of decision.events) {
        if (ev.type === "run.failed") await failRun(runId, ev.data.error);
        await appendRunEvent(runId, ev.type, ev.data as Record<string, unknown>);
      }

      if (decision.retry) retryError = error;
    };

    try {
      // Create ExecutorContext with all dependencies
      const ctx = await createExecutorContext({
        requestId: `req-${runId}`,
        runId,
        nodeId,
        sessionId,
        redis: appRedis,
        logger,
        models: services.models,
        metrics: services.metrics,
        config: createRuntimeConfig(),
        memory: services.memory,
        tools: services.tools,
        emitEvent: async (eventType: string, data: any) => {
          eventBus.emitEvent({ runId, type: eventType, data });
        },
      });

      // Every executor is the same shape: (input, ctx, config?) => Result.
      const result = await executor(input, ctx, config);

      // Handle Result type - check if error or success
      if (isErr(result)) {
        await disposeFailure(result.error);
      } else {
        const nodeResult = result.value;

        // Idempotency guard: only advance if THIS delivery flipped the node to
        // completed. A duplicate/stalled redelivery sees an already-completed
        // node and must NOT advance again (that would double-decrement the
        // run's pending counter and complete the run early).
        const flipped = await completeNode({ runId, nodeId, output: nodeResult });
        if (!flipped) {
          logger.info(
            { event: "node.duplicate", runId, workflowId, nodeId, kind },
            "Node already completed — skipping advance (duplicate delivery)",
          );
        } else {
          await appendRunEvent(runId, "node.completed", {
            nodeId,
            result: nodeResult,
          });

          logger.info(
            { event: "node.completed", runId, workflowId, sessionId, nodeId, kind },
            "Node execution completed",
          );

          await advanceWorkflow({
            runId,
            workflowId,
            sessionId,
            nodeId,
            output: nodeResult,
            input: { ...input, sessionId },
          });
        }
      }
    } catch (err) {
      await disposeFailure(err);
    }

    // Re-throw outside the try so a retryable failure is dispatched to BullMQ
    // exactly once (never re-caught by the block above).
    if (retryError) throw retryError;
};

// ── Worker lifecycle (explicit, so the worker process AND tests control it) ──

let runsWorker: Worker | null = null;
let nodesWorker: Worker | null = null;

/** Instantiate the BullMQ workers and start the reconciler. Idempotent. */
export function startWorkers(): { runsWorker: Worker; nodesWorker: Worker } {
  if (!runsWorker) {
    runsWorker = new Worker("runs", runJobHandler, {
      connection: bullConnection,
      concurrency: Number(envVar("WORKER_CONCURRENCY") ?? 5),
    });
  }
  if (!nodesWorker) {
    nodesWorker = new Worker("nodes", nodeJobHandler, {
      connection: bullConnection,
      concurrency: Number(envVar("WORKER_CONCURRENCY") ?? 10),
    });
  }
  startReconciler(Number(envVar("RECONCILER_INTERVAL_MS") ?? 30_000));
  return { runsWorker, nodesWorker };
}

/** Stop the reconciler and close both workers (does NOT close shared Redis/DB). */
export async function closeWorkers(): Promise<void> {
  stopReconciler();
  await runsWorker?.close();
  await nodesWorker?.close();
  runsWorker = null;
  nodesWorker = null;
}

export { runJobHandler, nodeJobHandler };
