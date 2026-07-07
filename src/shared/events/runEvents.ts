import { getDb } from "@/db";
import { nextSeq } from "@/shared/runState";
import { eventBus } from "./eventBus";
import type { RunEventRow } from "@/db/schema";

/**
 * Durable run events: persist to Postgres (source of truth, ordered by seq)
 * AND publish to Redis pub/sub for live SSE tail. This is the write path for
 * every lifecycle event (run.*, node.*, edge.followed).
 *
 * High-volume `token` streaming stays live-only — emit it via eventBus directly,
 * never through here.
 */
export async function appendRunEvent(
  runId: string,
  type: string,
  payload: Record<string, unknown> = {},
): Promise<number> {
  const seq = await nextSeq(runId);

  // Persist first, so a replay always includes what a live subscriber saw.
  await getDb()
    .insertInto("run_events")
    .values({ run_id: runId, seq, type, payload: JSON.stringify(payload) })
    .onConflict((oc) => oc.columns(["run_id", "seq"]).doNothing())
    .execute();

  eventBus.emitEvent({ runId, type, data: payload, seq });
  return seq;
}

/** Persisted event history for a run, ordered by seq, optionally after a seq. */
export async function getRunEvents(
  runId: string,
  afterSeq = 0,
): Promise<RunEventRow[]> {
  return getDb()
    .selectFrom("run_events")
    .selectAll()
    .where("run_id", "=", runId)
    .where("seq", ">", afterSeq)
    .orderBy("seq")
    .execute();
}
