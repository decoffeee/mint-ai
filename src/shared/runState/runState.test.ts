import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { getDb, closeDb } from "@/db";
import { getRedisClient } from "@/shared/redis/redis";
import {
  createRun,
  getRun,
  markRunning,
  completeRun,
  failRun,
  cancelRun,
  canTransition,
  startNode,
  completeNode,
  failNode,
  getRunNodes,
  nextSeq,
  addPending,
  decrPending,
  markVisited,
} from "./index";
import { appendRunEvent, getRunEvents } from "@/shared/events/runEvents";

const wf = "test.workflow";

afterAll(async () => {
  await closeDb();
  await getRedisClient().quit();
});

describe("run lifecycle", () => {
  it("creates a queued run and reads it back", async () => {
    const run = await createRun({ workflowId: wf, input: { message: "hi" } });
    expect(run.status).toBe("queued");
    expect(run.input).toEqual({ message: "hi" });
    const fetched = await getRun(run.id);
    expect(fetched?.id).toBe(run.id);
  });

  it("createRun is idempotent on a supplied runId", async () => {
    const id = randomUUID();
    await createRun({ runId: id, workflowId: wf });
    await createRun({ runId: id, workflowId: wf }); // no throw, no duplicate
    const run = await getRun(id);
    expect(run?.id).toBe(id);
  });

  it("queued → running stamps started_at and is idempotent", async () => {
    const { id } = await createRun({ workflowId: wf });
    expect(await markRunning(id)).toBe(true);
    const r1 = await getRun(id);
    expect(r1?.status).toBe("running");
    expect(r1?.started_at).not.toBeNull();
    // second call: no legal source → no update
    expect(await markRunning(id)).toBe(false);
  });

  it("running → completed persists output and finished_at", async () => {
    const { id } = await createRun({ workflowId: wf });
    await markRunning(id);
    expect(await completeRun(id, { reply: "done" })).toBe(true);
    const r = await getRun(id);
    expect(r?.status).toBe("completed");
    expect(r?.output).toEqual({ reply: "done" });
    expect(r?.finished_at).not.toBeNull();
    // cannot complete twice
    expect(await completeRun(id, { reply: "x" })).toBe(false);
  });

  it("queued → failed is allowed; completed is terminal", async () => {
    const { id } = await createRun({ workflowId: wf });
    expect(await failRun(id, { code: "BOOM" })).toBe(true);
    expect((await getRun(id))?.status).toBe("failed");
    // failed is terminal → cancel does nothing
    expect(await cancelRun(id)).toBe(false);
  });

  it("canTransition matches the documented table", () => {
    expect(canTransition("queued", "running")).toBe(true);
    expect(canTransition("running", "completed")).toBe(true);
    expect(canTransition("completed", "running")).toBe(false);
    expect(canTransition("running", "waiting")).toBe(true);
  });
});

describe("nodes", () => {
  it("reopens a FAILED node on retry (same row, attempt bumped)", async () => {
    const { id } = await createRun({ workflowId: wf });
    await startNode({ runId: id, nodeId: "n1", kind: "system.x", attempt: 0 });
    await failNode({ runId: id, nodeId: "n1", error: { code: "TIMEOUT" } });
    // retry: startNode reopens the failed node
    await startNode({ runId: id, nodeId: "n1", kind: "system.x", attempt: 1 });
    const nodes = await getRunNodes(id);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].status).toBe("running");
    expect(nodes[0].attempt).toBe(1);
  });

  it("completeNode is idempotent; a completed node is never reopened", async () => {
    const { id } = await createRun({ workflowId: wf });
    await startNode({ runId: id, nodeId: "n1", kind: "system.x", attempt: 0 });

    // First completion flips the row and returns true.
    expect(await completeNode({ runId: id, nodeId: "n1", output: { ok: 1 } })).toBe(true);
    // A duplicate completion is a no-op → returns false (worker must NOT advance).
    expect(await completeNode({ runId: id, nodeId: "n1", output: { ok: 2 } })).toBe(false);

    // A duplicate/stalled startNode must NOT reopen a completed node.
    await startNode({ runId: id, nodeId: "n1", kind: "system.x", attempt: 3 });
    const nodes = await getRunNodes(id);
    expect(nodes[0].status).toBe("completed");
    expect(nodes[0].output).toEqual({ ok: 1 }); // original output preserved
    expect(nodes[0].attempt).toBe(0); // not bumped
  });
});

describe("redis counters", () => {
  it("nextSeq is monotonic per run", async () => {
    const id = randomUUID();
    expect(await nextSeq(id)).toBe(1);
    expect(await nextSeq(id)).toBe(2);
    expect(await nextSeq(id)).toBe(3);
  });

  it("pending counter supports fan-out join arithmetic", async () => {
    const id = randomUUID();
    // start with 1 (entry), node fans out to 2 successors, then finishes itself
    await addPending(id, 1);
    await addPending(id, 2);
    expect(await decrPending(id)).toBe(2); // 1+2-1
    expect(await decrPending(id)).toBe(1);
    expect(await decrPending(id)).toBe(0); // join point
  });

  it("markVisited dedupes node ids", async () => {
    const id = randomUUID();
    expect(await markVisited(id, "a")).toBe(true);
    expect(await markVisited(id, "a")).toBe(false);
    expect(await markVisited(id, "b")).toBe(true);
  });
});

describe("run events", () => {
  it("appends persisted events with monotonic seq and replays in order", async () => {
    const { id } = await createRun({ workflowId: wf });
    const s1 = await appendRunEvent(id, "run.started", { workflowId: wf });
    const s2 = await appendRunEvent(id, "node.started", { nodeId: "n1" });
    const s3 = await appendRunEvent(id, "run.completed", { output: { ok: 1 } });
    expect([s1, s2, s3]).toEqual([1, 2, 3]);

    const all = await getRunEvents(id);
    expect(all.map((e) => e.type)).toEqual([
      "run.started",
      "node.started",
      "run.completed",
    ]);
    expect(all[1].payload).toEqual({ nodeId: "n1" });

    // replay-after-seq (for SSE catch-up handoff)
    const tail = await getRunEvents(id, s2);
    expect(tail.map((e) => e.type)).toEqual(["run.completed"]);
  });
});
