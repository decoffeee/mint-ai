import { FastifyInstance } from "fastify";
import { getRun, getRunNodes } from "@/shared/runState";

/**
 * GET /v1/runs/:runId — durable run status (from Postgres).
 * Returns 404 if the run is unknown.
 */
export async function routeRunsStatus(app: FastifyInstance) {
  app.get<{ Params: { runId: string } }>(
    "/v1/runs/:runId",
    async (request, reply) => {
      const { runId } = request.params;
      const run = await getRun(runId);
      if (!run) {
        return reply.code(404).send({ error: "run not found", runId });
      }
      const nodes = await getRunNodes(runId);

      return reply.code(200).send({
        runId: run.id,
        status: run.status,
        workflowId: run.workflow_id,
        sessionId: run.session_id,
        input: run.input,
        output: run.output,
        error: run.error,
        tokensUsed: run.tokens_used,
        createdAt: run.created_at,
        startedAt: run.started_at,
        finishedAt: run.finished_at,
        nodes: nodes.map((n) => ({
          nodeId: n.node_id,
          kind: n.kind,
          status: n.status,
          attempt: n.attempt,
          error: n.error,
          startedAt: n.started_at,
          finishedAt: n.finished_at,
        })),
      });
    },
  );
}
