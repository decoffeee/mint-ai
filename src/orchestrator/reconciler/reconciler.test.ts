import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
} from "vitest";
import {
  reconcileStuckRuns,
  reconcileRunningRuns,
  computeResumeFrontier,
} from "./index";
import {
  createRun,
  markRunning,
  startNode,
  completeNode,
  getRun,
} from "@/shared/runState";
import { runsQueue, nodesQueue } from "@/orchestrator/queue";
import { getWorkflow } from "@/workflows";
import { schemaWorkflow } from "@/workflows/workflowRegistry.type";
import { getRedisClient } from "@/shared/redis/redis";
import { getDb, closeDb } from "@/db";
import { sql } from "kysely";
import type { RunNodeRow } from "@/db/schema";

// Real registered workflow: system.guardPolicy → agents.reasoning (linear).
const WF_ID = "joker.chatbot";
const ENTRY = "system.guardPolicy";
const NEXT = "agents.reasoning";

async function cleanQueues() {
  await runsQueue.obliterate({ force: true }).catch(() => {});
  await nodesQueue.obliterate({ force: true }).catch(() => {});
}

/** Create a run already flipped to `running`, backdated so it's unambiguously
 * past any olderThanSec cutoff (started_at has microsecond precision while a
 * JS-computed cutoff is millisecond — same-ms collisions would else flake). */
async function makeRunning(workflowId = WF_ID): Promise<string> {
  const run = await createRun({ workflowId, input: { q: "hi" } });
  await markRunning(run.id);
  await getDb()
    .updateTable("runs")
    .set({ started_at: sql`now() - interval '1 minute'` })
    .where("id", "=", run.id)
    .execute();
  return run.id;
}

beforeAll(async () => {
  await cleanQueues();
  // Deterministic starting point for both sweeps on the shared dev DB.
  await getDb().deleteFrom("runs").where("status", "=", "queued").execute();
  await getDb().deleteFrom("runs").where("status", "=", "running").execute();
});

afterAll(async () => {
  await cleanQueues();
  await runsQueue.close();
  await nodesQueue.close();
  await closeDb();
  await getRedisClient().quit();
});

describe("reconcileStuckRuns (queued gap)", () => {
  it("re-enqueues a queued run that has no BullMQ job", async () => {
    // Simulate the crash gap: run row persisted, but never enqueued.
    const run = await createRun({
      workflowId: "test.reconcile",
      input: { payload: "x" },
    });

    expect(await runsQueue.getJob(run.id)).toBeFalsy();

    const count = await reconcileStuckRuns({ olderThanSec: 0 });
    expect(count).toBeGreaterThanOrEqual(1);

    const job = await runsQueue.getJob(run.id);
    expect(job).toBeTruthy();
    expect(job?.data.runId).toBe(run.id);
    expect(job?.data.workflowId).toBe("test.reconcile");
  });

  it("is idempotent — a second sweep does not create a duplicate job", async () => {
    const run = await createRun({ workflowId: "test.reconcile2" });
    await reconcileStuckRuns({ olderThanSec: 0 });
    await reconcileStuckRuns({ olderThanSec: 0 });
    const job = await runsQueue.getJob(run.id);
    expect(job).toBeTruthy();
  });
});

describe("computeResumeFrontier (pure)", () => {
  const wf = getWorkflow(WF_ID)!;
  const node = (over: Partial<RunNodeRow>): RunNodeRow =>
    ({ node_id: "", status: "running", input: null, output: null, ...over }) as RunNodeRow;

  it("fresh run (no node rows) → entry node", () => {
    const { frontier, visited } = computeResumeFrontier(wf, []);
    expect(frontier.map((n) => n.id)).toEqual([ENTRY]);
    expect(new Set(visited)).toEqual(new Set([ENTRY]));
  });

  it("completed node with an unstarted successor → the successor (lost enqueue)", () => {
    const nodes = [node({ node_id: ENTRY, status: "completed", output: { ok: true } })];
    const { frontier, visited } = computeResumeFrontier(wf, nodes);
    expect(frontier.map((n) => n.id)).toEqual([NEXT]);
    expect(new Set(visited)).toEqual(new Set([ENTRY, NEXT]));
  });

  it("interrupted running node (job vanished) → re-run that node", () => {
    const nodes = [node({ node_id: NEXT, status: "running" })];
    const { frontier } = computeResumeFrontier(wf, nodes);
    expect(frontier.map((n) => n.id)).toEqual([NEXT]);
  });

  it("a failed node in a still-running run → re-run it", () => {
    const nodes = [node({ node_id: ENTRY, status: "failed" })];
    const { frontier } = computeResumeFrontier(wf, nodes);
    expect(frontier.map((n) => n.id)).toEqual([ENTRY]);
  });

  it("all nodes completed → empty frontier (run is really done)", () => {
    const nodes = [
      node({ node_id: ENTRY, status: "completed" }),
      node({ node_id: NEXT, status: "completed", output: { reply: "done" } }),
    ];
    const { frontier } = computeResumeFrontier(wf, nodes);
    expect(frontier).toHaveLength(0);
  });

  it("completed ROUTER → only the chosen edge's target is in the frontier", () => {
    // Synthetic router graph: R fans out to X and Y; R completed with target X.
    const routerWf = schemaWorkflow.parse({
      id: "itest.router.frontier",
      entry: "R",
      nodes: [
        { id: "R", kind: "system.router" },
        { id: "X", kind: "system.nodeNoop" },
        { id: "Y", kind: "system.nodeNoop" },
      ],
      edges: [
        { from: "R", to: "X" },
        { from: "R", to: "Y" },
      ],
    });
    // Router output is { target, matched }; only `target` is consulted.
    const nodes = [
      node({ node_id: "R", status: "completed", output: { target: "X", matched: true } }),
    ];
    const { frontier, visited } = computeResumeFrontier(routerWf, nodes);
    expect(frontier.map((n) => n.id)).toEqual(["X"]); // Y excluded
    expect(new Set(visited)).toEqual(new Set(["R", "X"]));
  });
});

describe("reconcileRunningRuns (orphaned running gap)", () => {
  beforeEach(cleanQueues);

  it("no node rows → re-enqueues the entry node and sets pending=1", async () => {
    const runId = await makeRunning();

    const healed = await reconcileRunningRuns({ olderThanSec: 0 });
    expect(healed).toBeGreaterThanOrEqual(1);

    const job = await nodesQueue.getJob(`${runId}__${ENTRY}`);
    expect(job).toBeTruthy();
    expect(job?.data.nodeId).toBe(ENTRY);

    expect(await getRedisClient().get(`run:${runId}:pending`)).toBe("1");
    expect(new Set(await getRedisClient().smembers(`run:${runId}:visited`))).toEqual(
      new Set([ENTRY]),
    );
  });

  it("completed entry, lost successor → re-enqueues the successor with prevOutput", async () => {
    const runId = await makeRunning();
    await startNode({ runId, nodeId: ENTRY, kind: ENTRY, attempt: 0, input: { q: "hi" } });
    await completeNode({ runId, nodeId: ENTRY, output: { guard: "pass" } });

    await reconcileRunningRuns({ olderThanSec: 0 });

    const job = await nodesQueue.getJob(`${runId}__${NEXT}`);
    expect(job).toBeTruthy();
    expect(job?.data.nodeId).toBe(NEXT);
    // Predecessor output is threaded through as prevOutput.
    expect(job?.data.input?.prevOutput).toEqual({ guard: "pass" });

    expect(await getRedisClient().get(`run:${runId}:pending`)).toBe("1");
    expect(new Set(await getRedisClient().smembers(`run:${runId}:visited`))).toEqual(
      new Set([ENTRY, NEXT]),
    );
  });

  it("interrupted running node → re-enqueues it replaying its recorded input", async () => {
    const runId = await makeRunning();
    await startNode({ runId, nodeId: NEXT, kind: NEXT, attempt: 0, input: { seed: 42 } });
    // never completed — its job vanished

    await reconcileRunningRuns({ olderThanSec: 0 });

    const job = await nodesQueue.getJob(`${runId}__${NEXT}`);
    expect(job).toBeTruthy();
    expect(job?.data.input?.seed).toBe(42);
  });

  it("all nodes completed → force-completes the orphaned run", async () => {
    const runId = await makeRunning();
    await startNode({ runId, nodeId: ENTRY, kind: ENTRY, attempt: 0 });
    await completeNode({ runId, nodeId: ENTRY, output: { guard: "pass" } });
    await startNode({ runId, nodeId: NEXT, kind: NEXT, attempt: 0 });
    await completeNode({ runId, nodeId: NEXT, output: { reply: "final" } });

    await reconcileRunningRuns({ olderThanSec: 0 });

    const run = await getRun(runId);
    expect(run?.status).toBe("completed");
    expect(run?.output).toEqual({ reply: "final" });
    // No frontier job enqueued.
    expect(await nodesQueue.getJob(`${runId}__${NEXT}`)).toBeFalsy();
  });

  it("skips a run that still has a live node job (does not double-drive it)", async () => {
    const runId = await makeRunning();
    // A genuine in-flight node job for the entry.
    await nodesQueue.add(
      "node",
      { runId, workflowId: WF_ID, nodeId: ENTRY, kind: ENTRY, input: {}, config: {} },
      { jobId: `${runId}__${ENTRY}` },
    );

    await reconcileRunningRuns({ olderThanSec: 0 });

    // The successor was NOT enqueued and pending was NOT rewritten — the run is
    // left alone because real work is still in flight.
    expect(await nodesQueue.getJob(`${runId}__${NEXT}`)).toBeFalsy();
    expect(await getRedisClient().get(`run:${runId}:pending`)).toBeNull();
    expect((await getRun(runId))?.status).toBe("running");
  });

  it("two reconcilers sweeping the same orphan converge (no double-drive)", async () => {
    // Simulates two worker processes racing on the same orphaned run: completed
    // entry, lost successor. initPending is a SET and jobIds are deterministic,
    // so the end state must be identical to a single sweep — pending is 1, not 2.
    const runId = await makeRunning();
    await startNode({ runId, nodeId: ENTRY, kind: ENTRY, attempt: 0 });
    await completeNode({ runId, nodeId: ENTRY, output: { guard: "pass" } });

    await Promise.all([
      reconcileRunningRuns({ olderThanSec: 0 }),
      reconcileRunningRuns({ olderThanSec: 0 }),
    ]);

    // Exactly one frontier job (deterministic jobId dedups), entry not re-run.
    expect(await nodesQueue.getJob(`${runId}__${NEXT}`)).toBeTruthy();
    expect(await nodesQueue.getJob(`${runId}__${ENTRY}`)).toBeFalsy();
    // pending reflects a single in-flight node, not doubled.
    expect(await getRedisClient().get(`run:${runId}:pending`)).toBe("1");
    expect(new Set(await getRedisClient().smembers(`run:${runId}:visited`))).toEqual(
      new Set([ENTRY, NEXT]),
    );
    // Not force-completed — the frontier node hasn't actually run.
    expect((await getRun(runId))?.status).toBe("running");
  });
});
