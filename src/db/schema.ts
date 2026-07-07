import type { ColumnType, Generated, Selectable, Insertable, Updateable } from "kysely";

/**
 * Kysely database schema — the typed source of truth for SQL access.
 * Mirrors the DDL in docs/decisions/001-durable-spine.md.
 */

export type RunStatus =
  | "queued"
  | "running"
  | "waiting" // reserved for future suspend/resume (spec §3.2), unused in v2
  | "completed"
  | "failed"
  | "cancelled";

export type NodeStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "skipped";

/** DB-managed timestamp: selected as Date, never written by app code. */
type Timestamp = ColumnType<Date, never, never>;
/** App-written timestamp column (nullable), written as ISO string. */
type WritableTimestamp = ColumnType<Date | null, string | null, string | null>;
/** jsonb: selected already-parsed; written as a JSON string (we JSON.stringify). */
type Jsonb<T> = ColumnType<T, string, string>;
type NullableJsonb<T> = ColumnType<T | null, string | null, string | null>;

export interface RunsTable {
  id: string;
  workflow_id: string;
  workflow_version: Generated<string>;
  status: Generated<RunStatus>;
  input: Jsonb<Record<string, unknown>>;
  output: NullableJsonb<unknown>;
  error: NullableJsonb<unknown>;
  session_id: string | null;
  owner_id: Generated<string>;
  scope_id: Generated<string>;
  parent_run_id: string | null;
  tokens_used: Generated<number>;
  created_at: Generated<Timestamp>;
  started_at: WritableTimestamp;
  finished_at: WritableTimestamp;
}

export interface RunNodesTable {
  id: string;
  run_id: string;
  node_id: string;
  kind: string;
  status: Generated<NodeStatus>;
  attempt: Generated<number>;
  input: NullableJsonb<unknown>;
  output: NullableJsonb<unknown>;
  error: NullableJsonb<unknown>;
  started_at: WritableTimestamp;
  finished_at: WritableTimestamp;
}

export interface RunEventsTable {
  run_id: string;
  seq: number;
  type: string;
  payload: Jsonb<Record<string, unknown>>;
  created_at: Generated<Timestamp>;
}

export interface SessionsTable {
  id: string;
  owner_id: Generated<string>;
  scope_id: Generated<string>;
  workflow_id: string | null;
  created_at: Generated<Timestamp>;
  last_active_at: Generated<Timestamp>;
}

export interface SessionMessagesTable {
  id: Generated<number>;
  session_id: string;
  role: string;
  content: string;
  created_at: Generated<Timestamp>;
}

export interface Database {
  runs: RunsTable;
  run_nodes: RunNodesTable;
  run_events: RunEventsTable;
  sessions: SessionsTable;
  session_messages: SessionMessagesTable;
}

// Convenience row types
export type RunRow = Selectable<RunsTable>;
export type RunInsert = Insertable<RunsTable>;
export type RunUpdate = Updateable<RunsTable>;
export type RunNodeRow = Selectable<RunNodesTable>;
export type RunEventRow = Selectable<RunEventsTable>;
