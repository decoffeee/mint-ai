import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { startWorkers, closeWorkers } from "@/orchestrator/worker/index";
import { routeRunsChat } from "@/apps/api/routes/v1/runs/chat";
import { runsQueue, nodesQueue } from "@/orchestrator/queue";
import { eventBus } from "@/shared/events/eventBus";
import { awaitRunOutcome } from "./runOutcome";
import { closeDb } from "@/db";
import { closeRedis } from "@/shared/redis/redis";

/**
 * LIVE end-to-end against a REAL model + the real HTTP route + the real worker.
 * Opt-in only — gated on MINT_LIVE_E2E and a real (non-dummy) DEEPSEEK_API_KEY,
 * so the default `npm test` stays fast, free, and deterministic (this is skipped).
 *
 * Run once with the real key:
 *   set -a; source .env; set +a; MINT_LIVE_E2E=1 npx vitest run src/apps/api/live-e2e.test.ts
 * Preconditions: Redis up (npm run redis-start), Postgres up + migrated.
 *
 * Verifies the two fixes that were only exercised against mocks before:
 *   T2.3 — POST /v1/runs/chat returns a real non-empty reply through Fastify.
 *   T2.2 — the SSE token stream carries CLEAN prose, not raw JSOC JSON.
 */
const key = process.env.DEEPSEEK_API_KEY ?? "";
const LIVE = !!process.env.MINT_LIVE_E2E && key !== "" && key !== "test-deepseek-key";

const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();

describe.skipIf(!LIVE)("live e2e (real model)", () => {
  beforeAll(async () => {
    await runsQueue.obliterate({ force: true }).catch(() => {});
    await nodesQueue.obliterate({ force: true }).catch(() => {});
    startWorkers();
  });

  afterAll(async () => {
    await closeWorkers();
    await runsQueue.obliterate({ force: true }).catch(() => {});
    await nodesQueue.obliterate({ force: true }).catch(() => {});
    await closeDb();
    await closeRedis();
  });

  it("T2.3 — POST /v1/runs/chat returns a real reply", async () => {
    const app = Fastify();
    await app.register(routeRunsChat);

    const res = await app.inject({
      method: "POST",
      url: "/v1/runs/chat",
      payload: {
        sessionId: `live-http-${randomUUID()}`,
        input: { message: "Say hello in one short sentence." },
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(typeof body.reply).toBe("string");
    expect(body.reply.trim().length).toBeGreaterThan(0);
    // eslint-disable-next-line no-console
    console.log("[live] /chat reply:", JSON.stringify(body.reply));

    await app.close();
  }, 90_000);

  it("T2.2 — the token stream is CLEAN prose, not raw JSOC JSON", async () => {
    const runId = randomUUID();
    const tokens: string[] = [];
    const unsub = await eventBus.subscribeAndWait(runId, (ev) => {
      if (ev.type === "token" && ev.data?.content) tokens.push(String(ev.data.content));
    });

    await runsQueue.add(
      "start-run",
      {
        runId,
        workflowId: "joker.chatbot",
        sessionId: `live-stream-${randomUUID()}`,
        input: { message: "In one short sentence, say something friendly." },
      },
      { jobId: runId },
    );

    const outcome = await awaitRunOutcome(runId, 90_000);
    unsub();

    expect(outcome.status).toBe("completed");
    const streamed = tokens.join("");
    // eslint-disable-next-line no-console
    console.log("[live] streamed tokens:", JSON.stringify(streamed));

    expect(streamed.trim().length).toBeGreaterThan(0);
    // No JSOC scaffolding leaked into the stream.
    expect(streamed).not.toContain('{"v"');
    expect(streamed).not.toContain('"summary"');
    expect(streamed).not.toContain('jsoc-1');

    // Clean stream should cohere with the final reply.
    const reply = (outcome.status === "completed" && (outcome.output?.reply as string)) || "";
    expect(reply.trim().length).toBeGreaterThan(0);
    const s = norm(streamed);
    if (s.length >= 12) expect(norm(reply)).toContain(s.slice(0, 12));
  }, 120_000);
});
