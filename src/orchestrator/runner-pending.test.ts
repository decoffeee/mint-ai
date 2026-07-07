import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { advanceWorkflow } from "@/orchestrator/runner";
import { nodesQueue } from "@/orchestrator/queue";
import { registerWorkflow } from "@/workflows";
import { schemaWorkflow } from "@/workflows/workflowRegistry.type";
import { createRun, initPending, markVisited } from "@/shared/runState";
import { getRedisClient } from "@/shared/redis/redis";
import { closeDb } from "@/db";

/**
 * Deterministic proof of the fan-out reservation fix.
 *
 * The bug (increment `pending` AFTER enqueuing successors) only *manifests* with
 * multiple worker processes — a single in-process BullMQ worker picks up the
 * children only after the parent's handler fully returns, so an end-to-end test
 * can't reproduce the race. Instead we observe the invariant directly: at the
 * moment a successor is enqueued, its reservation must ALREADY be in `pending`.
 */
const WF_ID = "itest.pending";

beforeAll(() => {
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
});

afterAll(async () => {
  await closeDb();
  await getRedisClient().quit();
});

describe("advanceWorkflow reserves pending before dispatching successors", () => {
  it("has counted both successors by the time the first is enqueued", async () => {
    const runId = randomUUID();
    await createRun({ runId, workflowId: WF_ID, sessionId: "s", input: {} });
    await initPending(runId, 1); // entry A in flight
    await markVisited(runId, "A");

    const redis = getRedisClient();
    const pendingAtEnqueue: number[] = [];
    // Intercept the enqueue: record `pending` at the instant each child is added,
    // and DON'T actually enqueue (we're testing accounting, not execution).
    const spy = vi
      .spyOn(nodesQueue, "add")
      .mockImplementation(async () => {
        pendingAtEnqueue.push(Number(await redis.get(`run:${runId}:pending`)));
        return {} as any;
      });

    await advanceWorkflow({
      runId,
      workflowId: WF_ID,
      sessionId: "s",
      nodeId: "A",
      output: { echoed: 1 },
      input: {},
    });
    spy.mockRestore();

    // Two successors were enqueued.
    expect(pendingAtEnqueue).toHaveLength(2);
    // With reserve-before-enqueue, both children are already counted (1 for A +
    // 2 reserved = 3) at the first enqueue. The buggy order would show 1 here.
    expect(pendingAtEnqueue[0]).toBe(3);
    expect(pendingAtEnqueue[1]).toBe(3);
  });
});
