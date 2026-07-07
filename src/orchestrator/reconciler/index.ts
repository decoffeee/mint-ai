import { sql } from "kysely";
import { getDb } from "@/db";
import { runsQueue, nodesQueue } from "@/orchestrator/queue";
import { getWorkflow } from "@/workflows";
import { appendRunEvent } from "@/shared/events/runEvents";
import {
  getRunNodes,
  setVisited,
  initPending,
  completeRun,
} from "@/shared/runState";
import { logger } from "@/shared/logging";
import type { PropWorkflow, PropWorkflowNode } from "@/workflows/workflowRegistry.type";
import type { RunRow, RunNodeRow } from "@/db/schema";

/**
 * Reconciler — heals runs that a process crash (or lost job) left with no
 * BullMQ work in flight. Two gaps (decision doc §6):
 *
 *  1. `queued` run, never enqueued. POST /v1/runs inserts the run row and then
 *     enqueues; a crash in between leaves a `queued` run with no `runs` job.
 *     → re-enqueue the start-run job (jobId = runId).
 *
 *  2. `running` run, orphaned. A crash between `markRunning` and the entry
 *     enqueue, a lost mid-graph successor enqueue, or an evicted node job leaves
 *     a `running` run with no `runs`/`nodes` job that would otherwise hang
 *     forever. → recompute the resume frontier from the durable node state,
 *     rebuild the Redis counters to match, and re-enqueue the frontier.
 *
 * Both paths use deterministic jobIds (runId / `${runId}__${nodeId}`), so a
 * still-pending job is a no-op (BullMQ dedups) and the queued→running /
 * completeNode guards make a duplicate delivery harmless. The `running` path
 * only acts when NO live job exists for the run, so it never races real work —
 * and BullMQ's own stalled-job redelivery already covers jobs that *were*
 * enqueued and picked up.
 */

type ReconcileOpts = { olderThanSec?: number; limit?: number };

// A BullMQ job in one of these states will still run — the run is not orphaned.
const LIVE_STATES = new Set([
  "active",
  "waiting",
  "waiting-children",
  "delayed",
  "prioritized",
]);

// ─── Queued gap (unchanged behavior) ─────────────────────────────────────────

/**
 * Re-enqueue `queued` runs older than a threshold that have no BullMQ job.
 * Returns the number of runs re-enqueued.
 */
export async function reconcileStuckRuns(opts?: ReconcileOpts): Promise<number> {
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

// ─── Running (orphaned) gap ──────────────────────────────────────────────────

/** True if the run still has any BullMQ job that will run. */
async function hasLiveJob(runId: string, wf: PropWorkflow): Promise<boolean> {
  const runJob = await runsQueue.getJob(runId);
  if (runJob && LIVE_STATES.has(await runJob.getState())) return true;
  for (const node of wf.nodes) {
    const job = await nodesQueue.getJob(`${runId}__${node.id}`);
    if (job && LIVE_STATES.has(await job.getState())) return true;
  }
  return false;
}

/** A completed router node stores `{ target }`; other nodes have no target. */
function routerTarget(output: unknown): string | null {
  return output && typeof output === "object" && "target" in output
    ? String((output as { target: unknown }).target)
    : null;
}

/**
 * Recompute which nodes should be (re)enqueued to resume a stalled run, from
 * durable node state + the graph. Frontier =
 *   - interrupted in-flight nodes (a `running`/`failed` row whose job is gone), plus
 *   - successors of completed nodes that were never started (a lost enqueue),
 * with a fresh run getting just the entry node. Also returns the set of nodes
 * already known (completed ∪ frontier) so `visited` can be rebuilt exactly.
 */
export function computeResumeFrontier(
  wf: PropWorkflow,
  nodes: RunNodeRow[],
): { frontier: PropWorkflowNode[]; visited: string[] } {
  if (nodes.length === 0) {
    const entry = wf.nodes.find((n) => n.id === wf.entry);
    return { frontier: entry ? [entry] : [], visited: entry ? [entry.id] : [] };
  }

  const byId = new Map(nodes.map((n) => [n.node_id, n]));
  const completed = new Set(
    nodes.filter((n) => n.status === "completed").map((n) => n.node_id),
  );
  const frontierIds = new Set<string>();

  // Interrupted node whose job vanished (we only get here when no job is live).
  for (const n of nodes) {
    if (n.status === "running" || n.status === "failed") frontierIds.add(n.node_id);
  }

  // A completed node whose successor was never started → its enqueue was lost.
  for (const n of nodes) {
    if (n.status !== "completed") continue;
    const target = routerTarget(n.output);
    for (const edge of wf.edges) {
      if (edge.from !== n.node_id) continue;
      if (target && edge.to !== target) continue; // router: only the chosen edge
      if (completed.has(edge.to) || byId.has(edge.to)) continue; // done / in-flight
      frontierIds.add(edge.to);
    }
  }

  const frontier = [...frontierIds]
    .map((id) => wf.nodes.find((n) => n.id === id))
    .filter((n): n is PropWorkflowNode => Boolean(n));
  const visited = [...new Set([...completed, ...frontierIds])];
  return { frontier, visited };
}

/** Best terminal output for a run whose final completion was lost. */
function finalOutput(wf: PropWorkflow, nodes: RunNodeRow[]): unknown {
  const done = nodes.filter((n) => n.status === "completed");
  const leaf = done.find(
    (n) => !wf.edges.some((e) => e.from === n.node_id),
  );
  return (leaf ?? done[done.length - 1])?.output ?? null;
}

/** Reconstruct a node job's payload for a resumed frontier node. */
function resumeNodeData(
  run: RunRow,
  wf: PropWorkflow,
  node: PropWorkflowNode,
  byId: Map<string, RunNodeRow>,
) {
  const base = (run.input ?? {}) as Record<string, unknown>;
  const existing = byId.get(node.id);
  let input: Record<string, unknown>;
  if (existing?.input != null) {
    // Re-running an interrupted node — replay its exact recorded input.
    input = existing.input as Record<string, unknown>;
  } else {
    // A lost successor — rebuild input from its completed predecessor's output.
    const pred = wf.edges
      .filter((e) => e.to === node.id)
      .map((e) => byId.get(e.from))
      .find((p) => p?.status === "completed");
    input = pred
      ? { ...base, sessionId: run.session_id ?? undefined, prevOutput: pred.output }
      : { ...base };
  }
  return {
    runId: run.id,
    workflowId: wf.id,
    sessionId: run.session_id ?? undefined,
    nodeId: node.id,
    kind: node.kind,
    input,
    config: node.config ?? {},
  };
}

/**
 * Heal `running` runs older than a threshold that have no live BullMQ job.
 * Returns the number of runs healed (re-driven or force-completed).
 */
export async function reconcileRunningRuns(opts?: ReconcileOpts): Promise<number> {
  const olderThanSec = opts?.olderThanSec ?? 30;
  const limit = opts?.limit ?? 50;
  const cutoff = new Date(Date.now() - olderThanSec * 1000);

  const running = await getDb()
    .selectFrom("runs")
    .selectAll()
    .where("status", "=", "running")
    // Gate on start time so we never race a run whose entry enqueue is still
    // in flight (started milliseconds ago). coalesce guards a null started_at.
    .where(sql<boolean>`coalesce(started_at, created_at) < ${cutoff}`)
    .limit(limit)
    .execute();

  let healed = 0;
  for (const run of running) {
    const wf = getWorkflow(run.workflow_id);
    if (!wf) continue; // unknown workflow — can't safely resume; leave for ops
    if (await hasLiveJob(run.id, wf)) continue; // genuinely in flight

    const nodes = await getRunNodes(run.id);
    const { frontier, visited } = computeResumeFrontier(wf, nodes);

    if (frontier.length === 0) {
      // Every node finished but the run never flipped to completed (the final
      // decrement/complete was lost). Close it out with the terminal output.
      const output = finalOutput(wf, nodes);
      if (await completeRun(run.id, output)) {
        await appendRunEvent(run.id, "run.completed", {
          reconciled: true,
          output,
        });
        logger.warn(
          { event: "reconciler.completed_running", runId: run.id, workflowId: wf.id },
          "Reconciler completed an orphaned running run (lost final completion)",
        );
        healed++;
      }
      continue;
    }

    // Rebuild the Redis counters to match the recomputed frontier BEFORE
    // enqueuing, so the fan-out join is consistent when the frontier runs.
    await setVisited(run.id, visited);
    await initPending(run.id, frontier.length);

    const byId = new Map(nodes.map((n) => [n.node_id, n]));
    for (const node of frontier) {
      await nodesQueue.add("node", resumeNodeData(run, wf, node, byId), {
        jobId: `${run.id}__${node.id}`,
      });
      logger.warn(
        {
          event: "reconciler.resumed_node",
          runId: run.id,
          workflowId: wf.id,
          nodeId: node.id,
          kind: node.kind,
        },
        "Reconciler re-enqueued an orphaned running run's frontier node",
      );
    }
    healed++;
  }

  if (healed > 0) {
    logger.info(
      { event: "reconciler.swept_running", count: healed },
      "Reconciler healed orphaned running runs",
    );
  }
  return healed;
}

/** Run both sweeps. Used by the periodic loop. */
export async function reconcile(
  opts?: ReconcileOpts,
): Promise<{ queued: number; running: number }> {
  const queued = await reconcileStuckRuns(opts);
  const running = await reconcileRunningRuns(opts);
  return { queued, running };
}

// ─── Periodic loop ───────────────────────────────────────────────────────────

let timer: NodeJS.Timeout | null = null;

/** Start the periodic reconciler loop (worker process). */
export function startReconciler(intervalMs = 30_000): void {
  if (timer) return;
  timer = setInterval(() => {
    reconcile().catch((err) =>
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
