import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startWorkers, closeWorkers } from "@/orchestrator/worker/index";
import { registerWorkflow } from "@/workflows";
import { schemaWorkflow } from "@/workflows/workflowRegistry.type";
import { runsQueue, nodesQueue } from "@/orchestrator/queue";
import {
  createRun,
  markRunning,
  startNode,
  completeNode,
  getRun,
  getRunNodes,
} from "@/shared/runState";
import { getRunEvents } from "@/shared/events/runEvents";
import { reconcileRunningRuns } from "./index";
import { getRedisClient } from "@/shared/redis/redis";
import { getDb, closeDb } from "@/db";
import { sql } from "kysely";

/** Backdate a run's started_at so it is unambiguously past an olderThanSec:0
 * cutoff (avoids a sub-millisecond flake vs microsecond started_at). */
async function backdate(runId: string) {
  await getDb()
    .updateTable("runs")
    .set({ started_at: sql`now() - interval '1 minute'` })
    .where("id", "=", runId)
    .execute();
}

/**
 * True end-to-end: an orphaned `running` run is healed by the reconciler and
 * then driven to completion by the ACTUAL BullMQ worker.
 *
 *   A (noop) ──▶ B (noop)
 *
 * Two orphan shapes are exercised — a fresh run whose entry was never enqueued,
 * and a run whose entry completed but whose successor enqueue was lost — proving
 * the reconciler re-enqueues the right frontier AND that the worker resumes and
 * completes the run exactly once.
 */
const WF_ID = "itest.reconcile.e2e";

beforeAll(async () => {
  await runsQueue.obliterate({ force: true }).catch(() => {});
  await nodesQueue.obliterate({ force: true }).catch(() => {});
  registerWorkflow(
    schemaWorkflow.parse({
      id: WF_ID,
      entry: "A",
      nodes: [
        { id: "A", kind: "system.nodeNoop" },
        { id: "B", kind: "system.nodeNoop" },
      ],
      edges: [{ from: "A", to: "B" }],
    }),
  );
  startWorkers();
});

afterAll(async () => {
  await closeWorkers();
  await runsQueue.obliterate({ force: true }).catch(() => {});
  await nodesQueue.obliterate({ force: true }).catch(() => {});
  await closeDb();
  await getRedisClient().quit();
});

async function waitForTerminal(runId: string) {
  for (let i = 0; i < 60; i++) {
    const run = await getRun(runId);
    if (run && ["completed", "failed", "cancelled"].includes(run.status)) return run;
    await new Promise((r) => setTimeout(r, 100));
  }
  return getRun(runId);
}

async function assertHealedToCompletion(runId: string) {
  const run = await waitForTerminal(runId);
  expect(run?.status).toBe("completed");

  const done = (await getRunNodes(runId))
    .filter((n) => n.status === "completed")
    .map((n) => n.node_id)
    .sort();
  expect(done).toEqual(["A", "B"]);

  const completed = (await getRunEvents(runId)).filter((e) => e.type === "run.completed");
  expect(completed.length).toBe(1); // exactly once
}

describe("reconciler → real worker (orphaned running run)", () => {
  it("heals a fresh run whose entry was never enqueued, then completes it", async () => {
    const run = await createRun({ workflowId: WF_ID, input: { payload: "x" } });
    await markRunning(run.id); // running, but no entry job — the crash gap
    await backdate(run.id);

    const healed = await reconcileRunningRuns({ olderThanSec: 0 });
    expect(healed).toBeGreaterThanOrEqual(1);

    await assertHealedToCompletion(run.id);
  }, 30_000);

  it("heals a run whose successor enqueue was lost, then completes it", async () => {
    const run = await createRun({ workflowId: WF_ID, input: { payload: "y" } });
    await markRunning(run.id);
    await backdate(run.id);
    // Entry ran to completion, but its successor (B) was never enqueued.
    await startNode({ runId: run.id, nodeId: "A", kind: "system.nodeNoop", attempt: 0 });
    await completeNode({ runId: run.id, nodeId: "A", output: { from: "A" } });

    await reconcileRunningRuns({ olderThanSec: 0 });

    await assertHealedToCompletion(run.id);
  }, 30_000);
});
