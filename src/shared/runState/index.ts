import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { getDb } from "@/db";
import { getRedisClient } from "@/shared/redis/redis";
import type { RunStatus, RunRow, RunNodeRow } from "@/db/schema";

/**
 * Run state — the durable spine's write/read surface.
 *
 * Postgres owns run/node lifecycle (source of truth). Redis owns three cheap
 * per-run counters that would be awkward in SQL under concurrency:
 *   - run:{id}:seq      monotonic event sequence (INCR)
 *   - run:{id}:pending  in-flight node count for the fan-out join (INCRBY/DECR)
 *   - run:{id}:visited  set of node ids already enqueued (cycle guard / dedup)
 */

const COUNTER_TTL_SEC = 86_400; // 24h; matches run_events retention intent
const redis = () => getRedisClient();

const seqKey = (runId: string) => `run:${runId}:seq`;
const pendingKey = (runId: string) => `run:${runId}:pending`;
const visitedKey = (runId: string) => `run:${runId}:visited`;

// ─── Redis counters ──────────────────────────────────────────────────────────

/** Allocate the next monotonic event sequence for a run. */
export async function nextSeq(runId: string): Promise<number> {
  return redis().incr(seqKey(runId));
}

/** Initialize the in-flight node counter (called once, at run start). */
export async function initPending(runId: string, n: number): Promise<void> {
  await redis().set(pendingKey(runId), String(n));
}

/** Add to the in-flight counter (when N successors are enqueued). */
export async function addPending(runId: string, n: number): Promise<number> {
  return redis().incrby(pendingKey(runId), n);
}

/** Decrement the in-flight counter (when a node finishes). Returns the new value. */
export async function decrPending(runId: string): Promise<number> {
  return redis().decr(pendingKey(runId));
}

/** Mark a node visited; returns true if it was newly added (not seen before). */
export async function markVisited(
  runId: string,
  nodeId: string,
): Promise<boolean> {
  return (await redis().sadd(visitedKey(runId), nodeId)) === 1;
}

/**
 * Overwrite the visited set to exactly `nodeIds`. Only safe when nothing is in
 * flight for the run (used by the reconciler to rebuild a lost/inconsistent
 * `visited` set from durable node state before re-driving the frontier).
 */
export async function setVisited(
  runId: string,
  nodeIds: string[],
): Promise<void> {
  const r = redis();
  const key = visitedKey(runId);
  await r.del(key);
  if (nodeIds.length > 0) await r.sadd(key, ...nodeIds);
}

/** Best-effort TTL on the per-run counters (called when a run reaches a terminal state). */
export async function expireCounters(runId: string): Promise<void> {
  const r = redis();
  await Promise.all([
    r.expire(seqKey(runId), COUNTER_TTL_SEC),
    r.expire(pendingKey(runId), COUNTER_TTL_SEC),
    r.expire(visitedKey(runId), COUNTER_TTL_SEC),
  ]);
}

// ─── Lifecycle transitions ───────────────────────────────────────────────────

/** Legal run status transitions (docs/decisions/001-durable-spine.md §4). */
export const LEGAL_TRANSITIONS: Record<RunStatus, RunStatus[]> = {
  queued: ["running", "cancelled", "failed"],
  running: ["completed", "failed", "cancelled", "waiting"],
  waiting: ["running", "cancelled"],
  completed: [],
  failed: [],
  cancelled: [],
};

export function canTransition(from: RunStatus, to: RunStatus): boolean {
  return LEGAL_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Statuses from which `to` is reachable (used for race-safe conditional UPDATEs). */
function sourcesFor(to: RunStatus): RunStatus[] {
  return (Object.keys(LEGAL_TRANSITIONS) as RunStatus[]).filter((from) =>
    LEGAL_TRANSITIONS[from].includes(to),
  );
}

// ─── Runs ────────────────────────────────────────────────────────────────────

export type CreateRunInput = {
  runId?: string;
  workflowId: string;
  sessionId?: string | null;
  input?: Record<string, unknown>;
  ownerId?: string;
  scopeId?: string;
  parentRunId?: string | null;
};

/** Insert a run row in `queued`. Idempotent on a supplied runId (ON CONFLICT DO NOTHING). */
export async function createRun(i: CreateRunInput): Promise<RunRow> {
  const id = i.runId ?? randomUUID();
  await getDb()
    .insertInto("runs")
    .values({
      id,
      workflow_id: i.workflowId,
      session_id: i.sessionId ?? null,
      input: JSON.stringify(i.input ?? {}),
      owner_id: i.ownerId ?? "local",
      scope_id: i.scopeId ?? "local",
      parent_run_id: i.parentRunId ?? null,
    })
    .onConflict((oc) => oc.column("id").doNothing())
    .execute();

  const row = await getRun(id);
  if (!row) throw new Error(`createRun: run ${id} not found after insert`);
  return row;
}

export async function getRun(runId: string): Promise<RunRow | undefined> {
  return getDb()
    .selectFrom("runs")
    .selectAll()
    .where("id", "=", runId)
    .executeTakeFirst();
}

export async function getRunNodes(runId: string): Promise<RunNodeRow[]> {
  return getDb()
    .selectFrom("run_nodes")
    .selectAll()
    .where("run_id", "=", runId)
    .orderBy("started_at")
    .execute();
}

/**
 * Race-safe conditional status change. Only flips the row if its current status
 * legally reaches `to`. Returns true iff a row was updated (so callers can make
 * "emit run.completed exactly once" decisions).
 */
async function transition(
  runId: string,
  to: RunStatus,
  extra: Record<string, unknown> = {},
): Promise<boolean> {
  const res = await getDb()
    .updateTable("runs")
    .set({ status: to, ...extra })
    .where("id", "=", runId)
    .where("status", "in", sourcesFor(to))
    .executeTakeFirst();
  return Number(res.numUpdatedRows) > 0;
}

/** queued|waiting → running (idempotent); stamps started_at once. */
export async function markRunning(runId: string): Promise<boolean> {
  return transition(runId, "running", {
    started_at: sql`coalesce(started_at, now())`,
  });
}

export async function completeRun(
  runId: string,
  output: unknown,
): Promise<boolean> {
  const ok = await transition(runId, "completed", {
    output: JSON.stringify(output ?? null),
    finished_at: sql`now()`,
  });
  if (ok) await expireCounters(runId);
  return ok;
}

export async function failRun(runId: string, error: unknown): Promise<boolean> {
  const ok = await transition(runId, "failed", {
    error: JSON.stringify(error ?? null),
    finished_at: sql`now()`,
  });
  if (ok) await expireCounters(runId);
  return ok;
}

export async function cancelRun(
  runId: string,
  reason?: string,
): Promise<boolean> {
  const ok = await transition(runId, "cancelled", {
    error: JSON.stringify({ reason: reason ?? "cancelled" }),
    finished_at: sql`now()`,
  });
  if (ok) await expireCounters(runId);
  return ok;
}

/** Add tokens to the run's running total (metrics). */
export async function addTokens(runId: string, tokens: number): Promise<void> {
  if (!tokens) return;
  await getDb()
    .updateTable("runs")
    .set({ tokens_used: sql`tokens_used + ${tokens}` })
    .where("id", "=", runId)
    .execute();
}

// ─── Nodes ───────────────────────────────────────────────────────────────────

export async function startNode(i: {
  runId: string;
  nodeId: string;
  kind: string;
  attempt: number;
  input?: unknown;
}): Promise<void> {
  await getDb()
    .insertInto("run_nodes")
    .values({
      id: randomUUID(),
      run_id: i.runId,
      node_id: i.nodeId,
      kind: i.kind,
      status: "running",
      attempt: i.attempt,
      input: i.input === undefined ? null : JSON.stringify(i.input),
      started_at: sql`now()`,
    })
    .onConflict((oc) =>
      oc
        .columns(["run_id", "node_id"])
        .doUpdateSet((eb) => ({
          status: "running",
          attempt: eb.ref("excluded.attempt"),
          input: eb.ref("excluded.input"),
          started_at: sql`coalesce(run_nodes.started_at, now())`,
          finished_at: null,
          error: null,
        }))
        // Never reopen an already-completed node (duplicate/stalled delivery).
        // A failed node still reopens on retry (failed <> completed).
        .where(sql`run_nodes.status`, "<>", "completed"),
    )
    .execute();
}

/**
 * Mark a node completed. Conditional on the node not already being completed,
 * so a duplicate delivery is a no-op. Returns true iff THIS call flipped the row
 * — the worker only advances the workflow when that is true.
 */
export async function completeNode(i: {
  runId: string;
  nodeId: string;
  output: unknown;
}): Promise<boolean> {
  const res = await getDb()
    .updateTable("run_nodes")
    .set({
      status: "completed",
      output: JSON.stringify(i.output ?? null),
      finished_at: sql`now()`,
    })
    .where("run_id", "=", i.runId)
    .where("node_id", "=", i.nodeId)
    .where("status", "<>", "completed")
    .executeTakeFirst();
  return Number(res.numUpdatedRows) > 0;
}

export async function failNode(i: {
  runId: string;
  nodeId: string;
  error: unknown;
}): Promise<void> {
  await getDb()
    .updateTable("run_nodes")
    .set({
      status: "failed",
      error: JSON.stringify(i.error ?? null),
      finished_at: sql`now()`,
    })
    .where("run_id", "=", i.runId)
    .where("node_id", "=", i.nodeId)
    .execute();
}
