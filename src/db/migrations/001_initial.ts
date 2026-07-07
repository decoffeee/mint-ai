import { Kysely, sql } from "kysely";

/**
 * 001 — durable spine (runs, run_nodes, run_events, sessions, session_messages).
 * See docs/decisions/001-durable-spine.md. Retrofit-proof columns
 * (owner_id, scope_id, parent_run_id, waiting status) are present from day one.
 */

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TYPE run_status AS ENUM
      ('queued','running','waiting','completed','failed','cancelled');
  `.execute(db);

  await sql`
    CREATE TYPE node_status AS ENUM
      ('pending','running','completed','failed','skipped');
  `.execute(db);

  await sql`
    CREATE TABLE runs (
      id               uuid PRIMARY KEY,
      workflow_id      text        NOT NULL,
      workflow_version text        NOT NULL DEFAULT 'v1',
      status           run_status  NOT NULL DEFAULT 'queued',
      input            jsonb       NOT NULL DEFAULT '{}',
      output           jsonb,
      error            jsonb,
      session_id       text,
      owner_id         text        NOT NULL DEFAULT 'local',
      scope_id         text        NOT NULL DEFAULT 'local',
      parent_run_id    uuid        REFERENCES runs(id),
      tokens_used      integer     NOT NULL DEFAULT 0,
      created_at       timestamptz NOT NULL DEFAULT now(),
      started_at       timestamptz,
      finished_at      timestamptz
    );
  `.execute(db);
  await sql`CREATE INDEX runs_status_created_idx ON runs (status, created_at);`.execute(db);
  await sql`CREATE INDEX runs_session_idx ON runs (session_id);`.execute(db);

  await sql`
    CREATE TABLE run_nodes (
      id          uuid PRIMARY KEY,
      run_id      uuid        NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
      node_id     text        NOT NULL,
      kind        text        NOT NULL,
      status      node_status NOT NULL DEFAULT 'pending',
      attempt     integer     NOT NULL DEFAULT 0,
      input       jsonb,
      output      jsonb,
      error       jsonb,
      started_at  timestamptz,
      finished_at timestamptz,
      CONSTRAINT run_nodes_run_node_uq UNIQUE (run_id, node_id)
    );
  `.execute(db);
  await sql`CREATE INDEX run_nodes_run_idx ON run_nodes (run_id);`.execute(db);

  await sql`
    CREATE TABLE run_events (
      run_id     uuid        NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
      seq        bigint      NOT NULL,
      type       text        NOT NULL,
      payload    jsonb       NOT NULL DEFAULT '{}',
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (run_id, seq)
    );
  `.execute(db);

  await sql`
    CREATE TABLE sessions (
      id             text PRIMARY KEY,
      owner_id       text        NOT NULL DEFAULT 'local',
      scope_id       text        NOT NULL DEFAULT 'local',
      workflow_id    text,
      created_at     timestamptz NOT NULL DEFAULT now(),
      last_active_at timestamptz NOT NULL DEFAULT now()
    );
  `.execute(db);

  await sql`
    CREATE TABLE session_messages (
      id         bigserial PRIMARY KEY,
      session_id text        NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      role       text        NOT NULL,
      content    text        NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `.execute(db);
  await sql`CREATE INDEX session_messages_session_idx ON session_messages (session_id, created_at);`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS session_messages;`.execute(db);
  await sql`DROP TABLE IF EXISTS sessions;`.execute(db);
  await sql`DROP TABLE IF EXISTS run_events;`.execute(db);
  await sql`DROP TABLE IF EXISTS run_nodes;`.execute(db);
  await sql`DROP TABLE IF EXISTS runs;`.execute(db);
  await sql`DROP TYPE IF EXISTS node_status;`.execute(db);
  await sql`DROP TYPE IF EXISTS run_status;`.execute(db);
}
