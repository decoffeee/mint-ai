import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { startWorkers, closeWorkers } from "@/orchestrator/worker/index";
import { registerWorkflow } from "@/workflows";
import { schemaWorkflow } from "@/workflows/workflowRegistry.type";
import { runsQueue, nodesQueue } from "@/orchestrator/queue";
import { getRun, getRunNodes } from "@/shared/runState";
import { getRunEvents } from "@/shared/events/runEvents";
import { getRedisClient } from "@/shared/redis/redis";
import { closeDb } from "@/db";

/**
 * Real end-to-end test through the ACTUAL BullMQ worker on a FAN-OUT graph:
 *
 *        ┌─▶ B (noop)
 *   A ───┤
 *        └─▶ C (noop)
 *
 * A completes and enqueues both B and C. The run must complete exactly once,
 * only after BOTH leaves finish. This is the case the earlier tests never
 * covered — and the case the pending-counter reservation bug corrupted.
 */
const WF_ID = "itest.fanout";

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
        { id: "C", kind: "system.nodeNoop" },
      ],
      edges: [
        { from: "A", to: "B" },
        { from: "A", to: "C" },
      ],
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

async function runOnce() {
  const runId = randomUUID();
  await runsQueue.add(
    "start-run",
    { runId, workflowId: WF_ID, sessionId: "s", input: { payload: "x" } },
    { jobId: runId },
  );

  for (let i = 0; i < 60; i++) {
    const run = await getRun(runId);
    if (run && ["completed", "failed", "cancelled"].includes(run.status)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  return runId;
}

describe("fan-out through the real worker", () => {
  // Run several times: the old bug was a timing race, so a single pass could
  // pass by luck. Repeated runs make premature completion show up.
  it("completes exactly once, after BOTH branches finish", async () => {
    for (let iter = 0; iter < 5; iter++) {
      const runId = await runOnce();

      const run = await getRun(runId);
      expect(run?.status, `iter ${iter}: run status`).toBe("completed");

      const nodes = await getRunNodes(runId);
      const done = nodes.filter((n) => n.status === "completed").map((n) => n.node_id).sort();
      expect(done, `iter ${iter}: all three nodes completed`).toEqual(["A", "B", "C"]);

      const events = await getRunEvents(runId);
      const runCompleted = events.filter((e) => e.type === "run.completed");
      expect(runCompleted.length, `iter ${iter}: exactly one run.completed`).toBe(1);

      // run.completed must be the LAST event — i.e. it came after BOTH leaves'
      // node.completed. If the counter completed early, run.completed would sit
      // before one of the node.completed events.
      const maxSeq = Math.max(...events.map((e) => Number(e.seq)));
      expect(Number(runCompleted[0].seq), `iter ${iter}: run.completed is last`).toBe(maxSeq);

      const leafCompletedSeqs = events
        .filter((e) => e.type === "node.completed")
        .filter((e) => ["B", "C"].includes((e.payload as any)?.nodeId))
        .map((e) => Number(e.seq));
      expect(leafCompletedSeqs.length, `iter ${iter}: both leaves emitted node.completed`).toBe(2);
      for (const s of leafCompletedSeqs) {
        expect(s, `iter ${iter}: leaf completed before run.completed`).toBeLessThan(
          Number(runCompleted[0].seq),
        );
      }
    }
  }, 60_000);
});
