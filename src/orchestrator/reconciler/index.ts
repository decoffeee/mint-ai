import { sql } from "kysely";
import { getDb } from "@/db";
import { runsQueue } from "@/orchestrator/queue";
import { logger } from "@/shared/logging";

/**
 * Reconciler — heals the write-then-enqueue gap (decision doc §6).
 *
 * POST /v1/runs inserts the run row and then enqueues. If the process dies in
 * between (or the enqueue fails), the run is stuck in `queued` with no BullMQ
 * job. This finds such runs (queued and older than a threshold) and re-enqueues
 * them. Enqueue uses a deterministic jobId = runId, so a still-pending job is a
 * no-op (BullMQ dedups) and the runsWorker's queued→running guard makes a
 * duplicate delivery harmless.
 */
export async function reconcileStuckRuns(opts?: {
  olderThanSec?: number;
  limit?: number;
}): Promise<number> {
  const olderThanSec = opts?.olderThanSec ?? 30;
  const limit = opts?.limit ?? 50;
  const cutoff = new Date(Date.now() - olderThanSec * 1000);

  const stuck = await getDb()
    .selectFrom("runs")
    .select(["id", "workflow_id", "session_id", "input"])
    .where("status", "=", "queued")
    .where(sql<boolean>`created_at < ${cutoff}`)
    .limit(limit)
    .execute();

  for (const r of stuck) {
    await runsQueue.add(
      "start-run",
      {
        runId: r.id,
        workflowId: r.workflow_id,
        sessionId: r.session_id ?? undefined,
        input: r.input,
      },
      { jobId: r.id },
    );
    logger.warn(
      { event: "reconciler.requeued", runId: r.id, workflowId: r.workflow_id },
      "Re-enqueued stuck queued run",
    );
  }

  if (stuck.length > 0) {
    logger.info(
      { event: "reconciler.swept", count: stuck.length },
      "Reconciler re-enqueued stuck runs",
    );
  }
  return stuck.length;
}

let timer: NodeJS.Timeout | null = null;

/** Start the periodic reconciler loop (worker process). */
export function startReconciler(intervalMs = 30_000): void {
  if (timer) return;
  timer = setInterval(() => {
    reconcileStuckRuns().catch((err) =>
      logger.error({ event: "reconciler.error", err }, "Reconciler sweep failed"),
    );
  }, intervalMs);
  // Don't keep the process alive solely for the reconciler.
  timer.unref?.();
  logger.info({ event: "reconciler.started", intervalMs }, "Reconciler started");
}

/** Stop the reconciler loop (graceful shutdown / tests). */
export function stopReconciler(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
