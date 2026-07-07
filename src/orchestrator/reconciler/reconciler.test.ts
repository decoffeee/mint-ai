import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { reconcileStuckRuns } from "./index";
import { createRun } from "@/shared/runState";
import { runsQueue } from "@/orchestrator/queue";
import { getRedisClient } from "@/shared/redis/redis";
import { getDb, closeDb } from "@/db";

describe("reconcileStuckRuns", () => {
  beforeAll(async () => {
    await runsQueue.obliterate({ force: true }).catch(() => {});
    // Deterministic starting point: remove any leftover `queued` runs (from
    // other tests / prior runs) so this test's sweep only sees its own run.
    await getDb().deleteFrom("runs").where("status", "=", "queued").execute();
  });

  afterAll(async () => {
    await runsQueue.obliterate({ force: true }).catch(() => {});
    await runsQueue.close();
    await closeDb();
    await getRedisClient().quit();
  });

  it("re-enqueues a queued run that has no BullMQ job", async () => {
    // Simulate the crash gap: run row persisted, but never enqueued.
    const run = await createRun({
      workflowId: "test.reconcile",
      input: { payload: "x" },
    });

    // No live job yet.
    expect(await runsQueue.getJob(run.id)).toBeFalsy();

    const count = await reconcileStuckRuns({ olderThanSec: 0 });
    expect(count).toBeGreaterThanOrEqual(1);

    // A start-run job now exists with jobId === runId.
    const job = await runsQueue.getJob(run.id);
    expect(job).toBeTruthy();
    expect(job?.data.runId).toBe(run.id);
    expect(job?.data.workflowId).toBe("test.reconcile");
  });

  it("is idempotent — a second sweep does not create a duplicate job", async () => {
    const run = await createRun({ workflowId: "test.reconcile2" });
    await reconcileStuckRuns({ olderThanSec: 0 });
    await reconcileStuckRuns({ olderThanSec: 0 });
    // jobId=runId dedups → still exactly one job for this run.
    const job = await runsQueue.getJob(run.id);
    expect(job).toBeTruthy();
  });
});
