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

  // Phase 1: decide which successors are fresh (cycle guard / fan-in dedup).
  const toEnqueue: Array<{ id: string; kind: string; config?: Record<string, unknown> }> = [];
  for (const next of successors) {
    const nextNode = wf.nodes.find((n) => n.id === next);
    if (!nextNode) {
      logger.error(
        { event: "workflow.error", runId, workflowId, sessionId, nodeId, missingNode: next },
        "Edge points to unknown node",
      );
      continue;
    }
    const fresh = await markVisited(runId, nextNode.id);
    if (!fresh) {
      logger.warn(
        { event: "node.skipped", runId, workflowId, nodeId, toNode: nextNode.id },
        "Successor already visited — skipping (cycle guard / fan-in dedup)",
      );
      continue;
    }
    toEnqueue.push({ id: nextNode.id, kind: nextNode.kind, config: nextNode.config });
  }

  // Phase 2: RESERVE the successors in the in-flight counter BEFORE enqueuing any
  // of them. Otherwise a fast child (separate worker process) could complete and
  // decrement `pending` to 0 before this parent has counted its siblings, firing
  // run.completed early with partial output.
  if (toEnqueue.length > 0) await addPending(runId, toEnqueue.length);

  // Phase 3: enqueue the reserved successors.
  for (const nextNode of toEnqueue) {
    await appendRunEvent(runId, "edge.followed", { from: nodeId, to: nextNode.id });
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

  // Phase 4: this node is done — subtract it. Because siblings were reserved
  // above (before any could run), the counter can only reach 0 when every branch
  // has genuinely finished.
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
