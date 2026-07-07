# mint-ai architecture (for agents)

How a run actually flows, and where each concern lives. Pair this with
`node-catalog.md` (what's available) and `gotchas.md` (what's broken).

## Processes & datastores
- **API process** (`src/apps/api/index.ts`, `npm run dev`): Fastify. Accepts
  requests, writes the run row, enqueues, serves status/SSE. Does NOT execute nodes.
- **Worker process** (`src/apps/worker/index.ts`, `npm run dev:worker`): BullMQ
  workers + the reconciler. Executes nodes.
- **Redis**: BullMQ queue (dedicated connection), pub/sub for live events, hot
  session cache, and per-run counters (`seq`, `pending`, `visited`).
- **Postgres** (kysely): the durable source of truth — `runs`, `run_nodes`,
  `run_events`, `sessions`, `session_messages`. Rule: *if the process dies,
  anything you still need must be in Postgres.*

## Run lifecycle
```
POST /v1/runs ──▶ createRun (row = queued) ──▶ runsQueue.add(jobId=runId)
                                                        │
                        ┌───────────────────────────────┘  (worker process)
                        ▼
runsWorker:  markRunning (guarded) ─▶ run.started ─▶ initPending(1) ─▶ enqueue entry node
                        │
                        ▼
nodesWorker (per node):  startNode ─▶ node.started ─▶ resolveExecutor(kind)(input, ctx, config)
                        │
          ┌─────────────┴───────────────┐
       ok │                             │ err / throw
          ▼                             ▼
 completeNode ─▶ node.completed    disposeFailure: failNode, node.failed,
 advanceWorkflow(...)              (terminal) failRun + run.failed;
          │                        retryable+attempts-left → re-throw (BullMQ retries)
          ▼
 advanceWorkflow: for each successor not in `visited` → edge.followed + enqueue
   (jobId = runId__nodeId);  pending += enqueued;  pending -= 1;
   when pending == 0 → completeRun + run.completed
```

- **Node kind → executor**: `resolveExecutor(kind)` walks
  `executorRegistry.nodes.<kind.split(".")>`. Only the `nodes` branch is reachable
  as node kinds. (`worker/index.ts`)
- **Data between nodes**: a successor's input is `{ ...workflowInput, sessionId,
  prevOutput }`. A node's validated output is persisted to `run_nodes.output` and
  passed on as `prevOutput`. (`runner/index.ts`)
- **Branching**: `system.router` returns `{ target }`; `advanceWorkflow` then
  follows only the matching edge.
- **Fan-out join**: the Redis `pending` counter emits `run.completed` exactly
  once when all branches finish. `advanceWorkflow` reserves successors
  (increments `pending`) *before* enqueuing them, and `completeNode` is
  idempotent, so fan-out is safe (even across multiple worker processes).

## ExecutorContext (what a node gets)
`createExecutorContext` (worker) injects the real services:
- `ctx.models.getModel(id)` → a LangChain chat model (`services/models.ts`).
- `ctx.memory` → Redis cache + Postgres backing (`services/memory.ts`):
  `getSessionMessages` (newest-first), `addSessionMessage`, `getSessionSummary`,
  `updateSessionSummary` (merge).
- `ctx.tools.resolve(name)` → a tool handler from the registry (`services/tools.ts`).
- `ctx.metrics` → defined but **unwired** (no executor calls it; `tokens_used`
  stays 0).
- `ctx.logger`, `ctx.emitEvent(type, data)` (live-only; used for `token`),
  `ctx.isCancelled()` (reads a Redis flag; never called by executors),
  `ctx.config` (RuntimeConfig; most fields unread — see gotchas), `ctx.redis`.

## Events & observability
- `appendRunEvent(runId, type, payload)` (`shared/events/runEvents.ts`): allocate
  a monotonic `seq` (Redis INCR), persist to `run_events`, then publish to Redis
  pub/sub. `token` events are live-only (not persisted).
- Vocabulary: `run.started`, `node.started`, `node.completed`, `node.failed`,
  `edge.followed`, `run.completed`, `run.failed`, `run.cancelled`.
- SSE `GET /v1/runs/:id/stream` (and `/events`): replays persisted history by
  `seq`, then tails live. `GET /v1/runs/:id` returns durable run + node status.
- Sync endpoints `/chat`, `/deepseek`, `/onboarding` block on a live
  `run.completed` (no replay) — racy; see gotchas.

## Durability
- Run row is written *before* enqueue (write-then-enqueue). A **reconciler**
  (`orchestrator/reconciler`) re-enqueues runs stuck in `queued`. (It does NOT
  heal runs stuck in `running` — a gap; see gotchas.)
- Retry: BullMQ `attempts: 5`, exponential backoff. `decideFailure`
  (`worker/failure.ts`) decides retry from `error.retryable`; non-retryable
  errors are recorded and swallowed (no retry).

## Key files
`src/apps/{api,worker}/index.ts` · `src/orchestrator/{worker,runner,reconciler}/index.ts`
· `src/shared/runState/index.ts` · `src/shared/events/{eventBus,runEvents}.ts`
· `src/executors/{index,nodes/index,tools/index}.ts` · `src/db/{index,schema,migrations}`
· `src/workflows/{index,workflowRegistry.type}.ts`
