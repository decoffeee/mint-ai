import { FastifyInstance } from "fastify";
import { logger } from "@/shared/logging";
import {
  routeRunsPostInputSchema,
  routeRunsChatOutputSchema,
} from "./chat.type";
import { randomUUID } from "node:crypto";
import { runsQueue } from "@/orchestrator/queue";
import { awaitRunOutcome } from "@/apps/api/runOutcome";

/**
 * Enqueue a run and wait for its terminal outcome, then shape the reply.
 * awaitRunOutcome is race-free (awaited subscribe + durable catch-up + timeout),
 * so enqueue-then-await is safe even if the run finishes before we subscribe.
 */
async function runSync(
  reply: any,
  runId: string,
  workflowId: string,
  sessionId: string,
  input: unknown,
) {
  await runsQueue.add(
    "start-run",
    { runId, workflowId, sessionId, input },
    { jobId: runId },
  );

  try {
    const outcome = await awaitRunOutcome(runId);
    if (outcome.status === "failed") {
      logger.error({ runId, workflowId, error: outcome.error }, "Sync run failed");
      return reply.code(500).send({ error: "Workflow execution failed" });
    }
    return reply.code(200).send(
      routeRunsChatOutputSchema.parse({
        runId,
        reply: outcome.output?.reply ?? "",
        summary: outcome.output?.summary,
      }),
    );
  } catch (error) {
    logger.error({ runId, workflowId, error }, "Sync run error");
    return reply.code(504).send({ error: (error as Error).message });
  }
}

// ? Route plugin for POST /v1/runs/chat and /v1/runs/onboarding
export async function routeRunsChat(app: FastifyInstance) {
  app.post("/v1/runs/onboarding", async (request, reply) => {
    const body = routeRunsPostInputSchema.parse(request.body);
    return runSync(reply, randomUUID(), "business.onboarding", body.sessionId, body.input);
  });

  app.post("/v1/runs/chat", async (request, reply) => {
    const body = routeRunsPostInputSchema.parse(request.body);
    return runSync(reply, randomUUID(), "joker.chatbot", body.sessionId, body.input);
  });
}
