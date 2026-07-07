import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { startWorkers, closeWorkers } from "@/orchestrator/worker/index";
import { registerWorkflow } from "@/workflows";
import { schemaWorkflow } from "@/workflows/workflowRegistry.type";
import { runsQueue, nodesQueue } from "@/orchestrator/queue";
import { awaitRunOutcome } from "./runOutcome";
import { closeRedis } from "@/shared/redis/redis";
import { closeDb } from "@/db";

/**
 * Drives the EXACT sequence the sync endpoints use — enqueue start-run, then
 * awaitRunOutcome — through the real BullMQ worker on a noop graph (no LLM).
 * A noop run finishes in milliseconds, so completion routinely races (or beats)
 * the subscribe: this is precisely the fast-run gap the old endpoints dropped.
 */
const WF_ID = "itest.outcome.e2e";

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
  await closeRedis();
});

describe("sync endpoint path (enqueue → awaitRunOutcome) through the real worker", () => {
  it("returns a completed outcome for every run, even when it finishes fast", async () => {
    // Repeat: the bug was a race, so a single pass could pass by luck.
    for (let i = 0; i < 8; i++) {
      const runId = randomUUID();
      await runsQueue.add(
        "start-run",
        { runId, workflowId: WF_ID, sessionId: "s", input: { payload: i } },
        { jobId: runId },
      );

      const outcome = await awaitRunOutcome(runId, 10_000);
      expect(outcome.status, `iter ${i}`).toBe("completed");
    }
  }, 30_000);
});
