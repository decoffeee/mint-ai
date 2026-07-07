import { describe, it, expect, afterAll } from "vitest";
import { registerWorkflow } from "@/workflows";
import { schemaWorkflow } from "@/workflows/workflowRegistry.type";
import { advanceWorkflow } from "@/orchestrator/runner";
import {
  createRun,
  markRunning,
  initPending,
  markVisited,
  startNode,
  completeNode,
  failNode,
  failRun,
  getRun,
  getRunNodes,
} from "@/shared/runState";
import { appendRunEvent, getRunEvents } from "@/shared/events/runEvents";
import { getDb, closeDb } from "@/db";
import { getRedisClient } from "@/shared/redis/redis";

// A single-node workflow: advanceWorkflow finds no successors, so the
// pending-counter join completes the run. This exercises the runner's
// completion path deterministically, without a live BullMQ worker.
const WF_ID = "itest.single";
registerWorkflow(
  schemaWorkflow.parse({
    id: WF_ID,
    entry: "a",
    nodes: [{ id: "a", kind: "system.nodeNoop" }],
    edges: [],
  }),
);

/** Drive the lifecycle exactly as the runs/nodes workers would for one node. */
async function runSingleNode(input: Record<string, unknown>, output: unknown) {
  const { id } = await createRun({ workflowId: WF_ID, sessionId: "s", input });
  await markRunning(id);
  await appendRunEvent(id, "run.started", { workflowId: WF_ID });
  await initPending(id, 1);
  await markVisited(id, "a");

  await startNode({ runId: id, nodeId: "a", kind: "system.nodeNoop", attempt: 0, input });
  await appendRunEvent(id, "node.started", { nodeId: "a", kind: "system.nodeNoop" });
  await completeNode({ runId: id, nodeId: "a", output });
  await appendRunEvent(id, "node.completed", { nodeId: "a", result: output });
  await advanceWorkflow({
    runId: id,
    workflowId: WF_ID,
    sessionId: "s",
    nodeId: "a",
    output,
    input,
  });
  return id;
}

afterAll(async () => {
  await closeDb();
  await getRedisClient().quit();
});

describe("orchestration (durable spine)", () => {
  it("completes a run and persists an ordered event history", async () => {
    const id = await runSingleNode({ payload: "x" }, { echoed: "x" });

    const run = await getRun(id);
    expect(run?.status).toBe("completed");
    expect(run?.output).toEqual({ echoed: "x" });
    expect(run?.finished_at).not.toBeNull();

    const nodes = await getRunNodes(id);
    expect(nodes.map((n) => `${n.node_id}=${n.status}`)).toEqual(["a=completed"]);

    const events = await getRunEvents(id);
    expect(events.map((e) => e.type)).toEqual([
      "run.started",
      "node.started",
      "node.completed",
      "run.completed",
    ]);
    // seq is monotonic
    const seqs = events.map((e) => Number(e.seq));
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  it("run survives a process restart with queryable history", async () => {
    const id = await runSingleNode({ payload: "restart" }, { echoed: "restart" });
    expect((await getRun(id))?.status).toBe("completed");

    // Simulate a restart: drop the pool, then read again (getDb reopens it).
    await closeDb();
    getDb(); // fresh pool

    const run = await getRun(id);
    expect(run?.status).toBe("completed");
    expect(run?.output).toEqual({ echoed: "restart" });
    const events = await getRunEvents(id);
    expect(events.at(-1)?.type).toBe("run.completed");
  });

  it("a late subscriber can replay the full history after completion (SSE catch-up basis)", async () => {
    const id = await runSingleNode({ payload: "y" }, { echoed: "y" });

    // A client connecting AFTER the run finished replays everything from seq 0.
    const history = await getRunEvents(id, 0);
    expect(history.map((e) => e.type)).toContain("run.completed");
    expect(history.length).toBeGreaterThanOrEqual(4);

    // Replay-after-seq (the live handoff) returns only newer events.
    const lastSeq = Number(history.at(-1)!.seq);
    expect(await getRunEvents(id, lastSeq)).toHaveLength(0);
  });

  it("a terminal node failure marks the run failed with the error persisted", async () => {
    const { id } = await createRun({ workflowId: WF_ID, sessionId: "s" });
    await markRunning(id);
    await failNode({ runId: id, nodeId: "a", error: { code: "INVALID_INPUT" } });
    await failRun(id, { code: "INVALID_INPUT", message: "bad" });
    await appendRunEvent(id, "run.failed", { error: { code: "INVALID_INPUT" } });

    const run = await getRun(id);
    expect(run?.status).toBe("failed");
    expect(run?.error).toMatchObject({ code: "INVALID_INPUT" });
    // completed is unreachable from failed
    const events = await getRunEvents(id);
    expect(events.some((e) => e.type === "run.failed")).toBe(true);
  });
});
