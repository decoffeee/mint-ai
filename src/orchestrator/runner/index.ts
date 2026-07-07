// src/orchestrator/runner/index.ts

import { getWorkflow } from "@/workflows";
import { nodesQueue } from "@/orchestrator/queue";
import { logger } from "@/shared/logging";
import { appendRunEvent } from "@/shared/events/runEvents";
import {
  addPending,
  decrPending,
  markVisited,
  completeRun,
} from "@/shared/runState";

type AdvanceInput = {
  runId: string;
  workflowId: string;
  sessionId: string;
  nodeId: string;
  output?: unknown;
  input?: Record<string, unknown>;
};

/**
 * Advance the workflow after a node finishes.
 *
 * Fan-out join: the run's Redis `pending` counter tracks in-flight nodes. This
 * node enqueues its (unvisited) successors → `pending += enqueued`, then the
 * node itself is done → `pending -= 1`. When `pending` reaches 0, the run is
 * complete and `run.completed` is emitted exactly once (guarded by the
 * conditional running→completed transition). The `visited` set is the cycle
 * guard and the diamond-fan-in dedup; deterministic jobIds are a second line
 * of defense against duplicate enqueues.
 */
export async function advanceWorkflow({
  runId,
  workflowId,
  sessionId,
  nodeId,
  output,
  input,
}: AdvanceInput) {
  const wf = getWorkflow(workflowId);
  if (!wf) {
    logger.error(
      { event: "workflow.error", runId, workflowId, nodeId },
      `Unknown workflow: ${workflowId}`,
    );
    throw new Error(`Unknown workflow: ${workflowId}`);
  }

  // Router nodes declare a target in their output — only follow that edge.
  const routerTarget =
    output && typeof output === "object" && "target" in output
      ? (output as { target: string }).target
      : null;

  const successors = wf.edges
    .filter((e) => e.from === nodeId)
    .map((e) => e.to)
    .filter((to) => !routerTarget || to === routerTarget);

  let enqueued = 0;
  for (const next of successors) {
    const nextNode = wf.nodes.find((n) => n.id === next);
    if (!nextNode) {
      logger.error(
        { event: "workflow.error", runId, workflowId, sessionId, nodeId, missingNode: next },
        "Edge points to unknown node",
      );
      continue;
    }

    // Cycle guard / fan-in dedup: only enqueue a node the first time it is reached.
    const fresh = await markVisited(runId, nextNode.id);
    if (!fresh) {
      logger.warn(
        { event: "node.skipped", runId, workflowId, nodeId, toNode: nextNode.id },
        "Successor already visited — skipping (cycle guard / fan-in dedup)",
      );
      continue;
    }

    await appendRunEvent(runId, "edge.followed", {
      from: nodeId,
      to: nextNode.id,
    });

    await nodesQueue.add(
      "node",
      {
        runId,
        workflowId,
        sessionId,
        nodeId: nextNode.id,
        kind: nextNode.kind,
        input: { ...input, sessionId, prevOutput: output },
        config: nextNode.config ?? {},
      },
      { jobId: `${runId}__${nextNode.id}` }, // BullMQ jobIds cannot contain ':'
    );
    enqueued++;

    logger.info(
      {
        event: "node.enqueued",
        runId,
        workflowId,
        sessionId,
        fromNode: nodeId,
        toNode: nextNode.id,
        kind: nextNode.kind,
      },
      "Enqueued successor node",
    );
  }

  // Update the in-flight counter: add successors, subtract this finished node.
  if (enqueued > 0) await addPending(runId, enqueued);
  const remaining = await decrPending(runId);

  if (remaining <= 0) {
    // This node closed the last in-flight branch → the run is done.
    const didComplete = await completeRun(runId, output);
    if (didComplete) {
      logger.info(
        { event: "run.completed", runId, workflowId, sessionId, lastNode: nodeId },
        "Run completed",
      );
      await appendRunEvent(runId, "run.completed", { lastNode: nodeId, output });
    }
  }
}
