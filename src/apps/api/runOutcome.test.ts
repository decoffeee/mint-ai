import { describe, it, expect, afterAll } from "vitest";
import { awaitRunOutcome } from "./runOutcome";
import {
  createRun,
  markRunning,
  completeRun,
  failRun,
  cancelRun,
} from "@/shared/runState";
import { eventBus } from "@/shared/events/eventBus";
import { closeRedis } from "@/shared/redis/redis";
import { closeDb } from "@/db";

afterAll(async () => {
  await closeDb();
  await closeRedis();
});

async function newRunningRun(): Promise<string> {
  const run = await createRun({ workflowId: "test.outcome", input: {} });
  await markRunning(run.id);
  return run.id;
}

describe("awaitRunOutcome", () => {
  it("resolves from durable state when the run ALREADY completed before subscribing", async () => {
    // The exact bug the old endpoints had: a fast run finishes before any
    // live subscriber exists. There is no live event to catch — only the DB.
    const runId = await newRunningRun();
    await completeRun(runId, { reply: "hi", summary: { phase: "p", intent: "i" } });

    const outcome = await awaitRunOutcome(runId, 2000);
    expect(outcome.status).toBe("completed");
    if (outcome.status === "completed") {
      expect(outcome.output.reply).toBe("hi");
      expect(outcome.output.summary).toEqual({ phase: "p", intent: "i" });
    }
  });

  it("resolves failed from durable state when the run already failed", async () => {
    const runId = await newRunningRun();
    await failRun(runId, { code: "BOOM", message: "nope" });

    const outcome = await awaitRunOutcome(runId, 2000);
    expect(outcome.status).toBe("failed");
    if (outcome.status === "failed") expect(outcome.error.code).toBe("BOOM");
  });

  it("resolves from a live run.completed event emitted after subscribe", async () => {
    const runId = await newRunningRun(); // stays running in the DB

    const pending = awaitRunOutcome(runId, 3000);
    // Emit only after the subscription is active. awaitRunOutcome awaits the
    // Redis SUBSCRIBE internally; a short delay guarantees it is live.
    await new Promise((r) => setTimeout(r, 150));
    eventBus.emitEvent({
      runId,
      type: "run.completed",
      data: { output: { reply: "live", summary: { phase: "p", intent: "i" } } },
      seq: 99,
    });

    const outcome = await pending;
    expect(outcome.status).toBe("completed");
    if (outcome.status === "completed") expect(outcome.output.reply).toBe("live");
  });

  it("rejects with a timeout when the run never finishes", async () => {
    const runId = await newRunningRun(); // running, no event ever

    await expect(awaitRunOutcome(runId, 250)).rejects.toThrow(/did not finish/);
  });

  it("treats a cancelled run as a failed outcome", async () => {
    const runId = await newRunningRun();
    await cancelRun(runId, "user aborted");

    const outcome = await awaitRunOutcome(runId, 2000);
    expect(outcome.status).toBe("failed");
  });
});
