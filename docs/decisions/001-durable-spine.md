# 001 — Durable Spine (Postgres) Design

**Status:** Approved & implemented in Phase 3 (2026-07-07). See the `feat(db)`
… `test:` Phase 3.1–3.7 commits. This document remains the design of record;
the "future upgrade" notes (transactional outbox, richer metrics) are still open.
**Date:** 2026-07-07
**Depends on:** Phase 1 (complete).

---

## Context & goal

Today a run is ephemeral: the API enqueues a BullMQ job, workers process a chain
of node jobs, and results exist only as live SSE events (pub/sub, no replay) plus
BullMQ job state that is deleted on completion (`removeOnComplete: true`). There
is no queryable run record — `GET /v1/runs/:id` cannot be implemented, and a
client that connects to SSE after a run finishes sees nothing.

Phase 3 introduces **Postgres as the durable source of truth** for runs, node
results, and events, with Redis kept as the hot path (queue, pub/sub fan-out,
session cache). This document settles the schema, the ownership split, the run
lifecycle, the event vocabulary, the dual-write strategy, and the data-access
library — so Phase 3 is mechanical.

Everything here honors the three **retrofit-proof commitments** from the build
spec §3 (principals/scope, suspendable runs, composable runs), even though v2
has one principal and won't yet exercise them.

---

## Decision 1 — Data-access library: **kysely**

**Chosen: kysely** (typed query builder) over drizzle and over a full ORM.

Rationale:
- The codebase is already "types from one source" (Zod). kysely is a thin,
  typed SQL builder with no decorators, no entity classes, and no migration
  magic — SQL stays legible, which matters for a queue/runtime where we care
  about exact locking and upsert semantics (`SELECT … FOR UPDATE SKIP LOCKED`,
  `INSERT … ON CONFLICT`).
- Migrations are hand-written SQL (kysely's migrator runs plain up/down files),
  which keeps the schema reviewable and avoids generated-migration drift.
- drizzle is a fine alternative; the deciding factor is that kysely's model is
  "SQL you can see" with the least framework surface for a solo maintainer.

Package footprint: `kysely` + `pg`. Migrations live in `src/db/migrations/`,
the typed schema interface in `src/db/schema.ts`, and a singleton pool in
`src/db/index.ts` (mirrors `src/shared/redis/redis.ts`).

---

## Decision 2 — Ownership split (the load-bearing rule)

> **If the process dies, anything you still need must be in Postgres.**

| Concern | Owner | Notes |
|---|---|---|
| Job queue, retries, backoff | **Redis / BullMQ** | Unchanged. |
| Event fan-out to SSE (live tail) | **Redis pub/sub** | Low-latency delivery only. |
| Hot session cache (messages, summary) | **Redis** | Unchanged (`session:*`), still bounded by `memoryConfig`. |
| Run state & lifecycle | **Postgres** | `runs` — the object that *is* the run. |
| Per-node attempt results | **Postgres** | `run_nodes`. |
| Event log (durable, replayable) | **Postgres** | `run_events`, append-only, ordered by `seq`. |
| Durable session history (audit) | **Postgres** | `sessions`, `session_messages` — Redis remains the cache. |

Streaming `token` events are **Redis-only** (never persisted — too high-volume,
no value after the fact). Everything else is persisted to `run_events` and also
published to Redis for live tail.

---

## Decision 3 — Schema (first migration)

All tables carry `owner_id` and `scope_id` from day one (spec §3.1). `runs`
carries `parent_run_id` (§3.3). The `runs.status` enum includes `waiting`
(§3.2). None of these are *used* by v2 logic yet; they exist so the personal →
org path never needs a table rewrite.

```sql
-- Lifecycle status; `waiting` is reserved for future suspend/resume (unused in v2).
CREATE TYPE run_status AS ENUM
  ('queued','running','waiting','completed','failed','cancelled');

CREATE TYPE node_status AS ENUM
  ('pending','running','completed','failed','skipped');

CREATE TABLE runs (
  id             uuid PRIMARY KEY,
  workflow_id    text        NOT NULL,
  workflow_version text      NOT NULL DEFAULT 'v1',
  status         run_status  NOT NULL DEFAULT 'queued',
  input          jsonb       NOT NULL DEFAULT '{}',
  output         jsonb,
  error          jsonb,
  session_id     text,
  owner_id       text        NOT NULL DEFAULT 'local',   -- retrofit-proof (§3.1)
  scope_id       text        NOT NULL DEFAULT 'local',   -- retrofit-proof (§3.1)
  parent_run_id  uuid        REFERENCES runs(id),        -- retrofit-proof (§3.3)
  tokens_used    integer     NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  started_at     timestamptz,
  finished_at    timestamptz
);
CREATE INDEX runs_status_created_idx ON runs (status, created_at);   -- reconciler scan
CREATE INDEX runs_session_idx        ON runs (session_id);

CREATE TABLE run_nodes (
  id          uuid PRIMARY KEY,
  run_id      uuid        NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  node_id     text        NOT NULL,   -- the workflow node id
  kind        text        NOT NULL,
  status      node_status NOT NULL DEFAULT 'pending',
  attempt     integer     NOT NULL DEFAULT 0,
  input       jsonb,
  output      jsonb,
  error       jsonb,
  started_at  timestamptz,
  finished_at timestamptz
);
CREATE INDEX run_nodes_run_idx ON run_nodes (run_id);

-- Append-only source of truth for a run's timeline. `seq` is per-run, monotonic.
CREATE TABLE run_events (
  run_id     uuid        NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  seq        bigint      NOT NULL,
  type       text        NOT NULL,
  payload    jsonb       NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, seq)
);

CREATE TABLE sessions (
  id             text PRIMARY KEY,
  owner_id       text        NOT NULL DEFAULT 'local',
  scope_id       text        NOT NULL DEFAULT 'local',
  workflow_id    text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE session_messages (
  id         bigserial PRIMARY KEY,
  session_id text        NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  role       text        NOT NULL,   -- user | assistant | system | tool
  content    text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX session_messages_session_idx ON session_messages (session_id, created_at);
```

`seq` assignment: allocate per run via a Redis `INCR run:{id}:seq` (cheap,
monotonic, survives concurrent node workers), and write that value into
`run_events.seq`. The `(run_id, seq)` PK makes double-writes idempotent.

---

## Decision 4 — Run lifecycle

```
queued ──▶ running ──▶ completed
   │          │  ▲         
   │          │  └──── waiting ────┐   (reserved; unused in v2)
   │          ▼                    ▼
   └──────▶ failed            (resume) running
   │
   └──────▶ cancelled   (from queued or running)
```

Legal transitions (enforced in the run-state module; illegal transitions throw):

| From | To | Trigger |
|---|---|---|
| `queued` | `running` | first node dequeued |
| `queued` | `cancelled` | cancel before start |
| `running` | `completed` | terminal node(s) done, pending-count = 0 |
| `running` | `failed` | a node fails terminally (non-retryable / retries exhausted) |
| `running` | `cancelled` | cancel mid-run |
| `running` | `waiting` | **reserved** (suspend) — not emitted in v2 |
| `waiting` | `running` | **reserved** (resume) — not emitted in v2 |

`completed`/`failed`/`cancelled` are terminal. Resume semantics (spec §3.2) are
defined against `run_events`: replay events by `seq` to reconstruct position,
then continue from the next node as a fresh BullMQ job. v2 must not *preclude*
this; it need not implement it.

---

## Decision 5 — Event vocabulary

Persisted to `run_events` **and** published to Redis for live SSE:

| Event | When | Payload |
|---|---|---|
| `run.started` | run leaves `queued` | `{ workflowId }` |
| `node.started` | a node begins | `{ nodeId, kind, attempt }` |
| `node.completed` | node returns ok | `{ nodeId, output }` |
| `node.failed` | node attempt fails | `{ nodeId, error, willRetry }` |
| `edge.followed` | successor enqueued | `{ from, to }` |
| `run.completed` | pending-count hits 0 | `{ output }` |
| `run.failed` | terminal node failure | `{ nodeId, error }` |
| `run.cancelled` | cancel applied | `{ reason }` |

Redis-only (not persisted): `token` (streaming deltas).

Reserved for Phase 5 (observability), persisted when added:
`model.request` / `model.response` (latency, token counts, cost),
`tool.call.started` / `tool.call.completed` (input, output, latency; secret
values redacted before persistence).

This supersedes both current event definitions (`schemaRunEvent` in
`stream.type.ts` and the dead `src/types/events.ts`). Phase 1 already added
`node.failed` / `run.failed` to `schemaRunEvent`; note this doc standardizes on
`run.completed` / `node.completed` — the current code emits `run.finished` /
`node.finished`, which Phase 3 renames (with a compatibility shim on the SSE
route for one release if needed).

---

## Decision 6 — Dual-write strategy: **write-then-enqueue + reconciler**

`POST /v1/runs` must both (a) INSERT the `runs` row and (b) enqueue the BullMQ
job. These hit two systems with no shared transaction. Three options:

1. **Persist lazily on worker pickup** — ✗ rejected. `GET /v1/runs/:id`
   immediately after `POST` would 404; the whole point is a queryable record.
2. **Transactional outbox** — write the run row and an `outbox` row in one PG
   transaction; a relay publishes outbox rows to BullMQ. Strongest guarantee,
   but adds a relay process and table. **Documented as the future upgrade.**
3. **Write-then-enqueue + reconciler** — ✓ **chosen for v2.**

Chosen flow:
1. API `INSERT runs (status='queued')`, commit.
2. API enqueues the BullMQ job.
3. If step 2 fails (or the process dies between 1 and 2), a periodic
   **reconciler** finds `runs` where `status='queued'` and `created_at` older
   than N seconds (e.g. 30s) with no live BullMQ job, and re-enqueues them.

The reconciler is a small BullMQ repeatable job (or an interval in the worker
process). It makes the enqueue **at-least-once**; node execution idempotency
(deterministic `jobId = runId:nodeId`, a `visited` set) makes duplicates safe.
This is the pragmatic sweet spot for an internal runtime: no outbox relay, but
no lost runs.

---

## Service layer (Phase 3 shape, recorded here for reference)

Phase 3 replaces the worker's no-op DI stubs with real services injected into
every executor. Recorded now so the schema above lines up with the interfaces:

```ts
type Services = {
  models: ModelService;    // LangChain adapters; records latency/tokens per call
  memory: MemoryService;   // Redis cache + Postgres backing; honors memoryConfig
  tools: ToolService;      // HTTP tools; future capability-grant enforcement point
  events: EventService;    // append run_events (PG) + publish to Redis pub/sub
  metrics: MetricsService;  // tokens (tiktoken), latency, cost — real, not stubs
  logger: Logger;
};
```

After Phase 3, `grep` for direct `sessionStore` / `chatModels` imports inside
executors must return nothing — they go through `ctx`/services.

---

## Acceptance for this decision

Approve or amend: the kysely choice, the schema (esp. the retrofit-proof
columns), the write-then-enqueue + reconciler strategy, and the event-name
change (`*.finished` → `*.completed`). On approval, Phase 3 implements the
migration, the run-state module, event persistence + SSE replay, `GET
/v1/runs/:id`, the reconciler, and the worker/API process split.

**Until approved, no Phase 3 code is written.**
