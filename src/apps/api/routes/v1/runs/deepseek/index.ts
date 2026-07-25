import { FastifyInstance } from "fastify";
import { logger } from "@/shared/logging";
import {
  routeRunsPostInputSchema,
  routeRunsDeepseekOutputSchema,
} from "./deepseek.type";
import { randomUUID } from "node:crypto";
import { runsQueue } from "@/orchestrator/queue";
import { awaitRunOutcome } from "@/apps/api/runOutcome";

export async function routeRunsDeepseek(app: FastifyInstance) {
  app.post("/v1/runs/deepseek", async (request, reply) => {
    const body = routeRunsPostInputSchema.parse(request.body);
    const runId = randomUUID();
    const workflowId = "deepseek.reasoning";

    await runsQueue.add(
      "start-run",
      { runId, workflowId, sessionId: body.sessionId, input: body.input },
      { jobId: runId },
    );

    try {
      const outcome = await awaitRunOutcome(runId);
      if (outcome.status === "failed") {
        logger.error({ runId, error: outcome.error }, "Deepseek run failed");
        return reply.code(500).send({ error: "Workflow execution failed" });
      }
      return reply.code(200).send(
        routeRunsDeepseekOutputSchema.parse({
          runId,
          reply: outcome.output?.reply ?? "",
          summary: outcome.output?.summary,
        }),
      );
    } catch (error) {
      logger.error({ runId, error }, "Deepseek endpoint error");
      return reply.code(504).send({ error: (error as Error).message });
    }
  });
}
