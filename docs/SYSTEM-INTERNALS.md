# mint-ai — System Internals & Improvement Guide (As-Built)

**Generated:** 2026-07-06
**Scope:** How the system *actually* works today, grounded in `src/`, plus where the
code diverges from `docs/01–10` and a prioritized improvement backlog.

> This document was produced by reading the source, not the docs. Where the older
> docs (dated 2026-06-04) claim something the code contradicts, the **code wins** and
> the divergence is flagged. Package name is still `vAgent_v2` in
> [package.json](../package.json); "mint-ai" is the product name.

---

## 1. What it is (one paragraph)

A Node.js/TypeScript engine that runs **LLM-powered workflows defined as directed
graphs**. A workflow is a set of `nodes` connected by `edges`. A client POSTs a run;
the API enqueues it on a Redis-backed **BullMQ** queue; **workers** pull jobs, resolve
each node to an **executor** function, run it (validate → reason with an LLM → call
tools), then follow graph edges to enqueue successor nodes. Session state (chat history
+ a JSON summary) lives in **Redis**. Progress is streamed to clients over **SSE** via a
Redis pub/sub **event bus**. Model access is through **LangChain** adapters (DeepSeek,
OpenAI, Claude).

**Stack:** Fastify 5, BullMQ 5, ioredis 5, LangChain 0.3 (`@langchain/anthropic`,
`@langchain/openai`, `@langchain/deepseek`), Zod 4, Pino 9, tsx, Vitest. Package
manager: pnpm. See [package.json](../package.json).

---

## 2. Process & runtime topology

There are two logical apps, but **by default they run in one process**:

| App | Entry | Notes |
|-----|-------|-------|
| API | [src/apps/api/index.ts](../src/apps/api/index.ts) | Fastify server on `VAGENT_PORT` (default 3000). |
| Worker | [src/orchestrator/worker/index.ts](../src/orchestrator/worker/index.ts) | BullMQ workers for `runs` + `nodes` queues. |

**Key fact the docs omit:** the API entry does `import "@/orchestrator/worker/index"`
([api/index.ts:9](../src/apps/api/index.ts#L9)), so **starting the API also starts the
workers in-process**. `npm run dev` runs both together. `npm run dev-worker` exists to
run workers standalone, but the default dev path is single-process. This matters for the
"stateless / horizontally scalable" claim — it's *achievable* (all state is in Redis)
but the default wiring is not actually split.

```
Client ──REST/SSE──▶ Fastify API ──enqueue──▶ Redis (BullMQ: "runs","nodes")
                          ▲                          │
                          │ SSE (Redis pub/sub)      ▼
                          └──────────────────── Worker pool
                                                  │  ├─ resolve executor by kind
                                                  │  ├─ run node (LLM via LangChain)
                                                  │  └─ advanceWorkflow → enqueue successors
                                                  ▼
                                    Redis (session:*:messages, session:*:summary)
```

---

## 3. HTTP surface (actual routes)

Registered in [api/index.ts](../src/apps/api/index.ts) and
[routes/v1/index.ts](../src/apps/api/routes/v1/index.ts):

| Method & path | File | Purpose |
|---------------|------|---------|
| `POST /v1/runs` | [runs/post](../src/apps/api/routes/v1/runs/post/index.ts) | Enqueue a run; returns `202 { runId }`. |
| `GET /v1/runs/:id/stream` | [runs/stream](../src/apps/api/routes/v1/runs/stream/index.ts) | SSE stream of run events. |
| `POST /v1/runs/chat` | [runs/chat](../src/apps/api/routes/v1/runs/chat/index.ts) | Synchronous chat path. |
| `POST /v1/runs/deepseek` | [runs/deepseek](../src/apps/api/routes/v1/runs/deepseek/index.ts) | DeepSeek-specific route. |
| `* /v1/runs/testapi` | [runs/testapi](../src/apps/api/routes/v1/runs/testapi/index.ts) | Dev/test helper. |
| `GET /v1/healthz` | [health](../src/apps/api/routes/v1/health/index.ts) | Health check. |

There are `auth` and `security` plugins ([plugins/auth.ts](../src/apps/api/plugins/auth.ts),
[plugins/security.ts](../src/apps/api/plugins/security.ts)) and **hand-rolled CORS** in
`onSend`/`onRequest` hooks. Fastify's own logger config is commented out; logging goes
through a standalone Pino instance in [shared/logging](../src/shared/logging/index.ts).

> **Divergence:** docs list `GET /v1/runs/:id` (status lookup). It is not wired in
> `api/index.ts`. There is no persisted run-status store — runs exist only as queue jobs
> and event streams (see §9, gap G4).

---

## 4. Queues & retry ([orchestrator/queue](../src/orchestrator/queue/index.ts))

Two queues, both configured identically:

```ts
attempts: 5,
backoff: { type: "exponential", delay: 1000 }, // 1s,2s,4s,8s...
removeOnComplete: true,
removeOnFail: false,
```

- `runs` — one job per workflow run (orchestration level).
- `nodes` — one job per node execution.

Worker concurrency comes from `VAGENT_WORKER_CONCURRENCY` (default 5 for `runs`, 10 for
`nodes`).

> **Divergence / bug (see G1):** the reasoning executor returns typed errors with a
> `retryable: false` flag, but the worker `throw`s on *any* error result, so BullMQ
> retries **5×** even for non-retryable errors (bad input, config errors). The
> `retryable` flag is currently dead.

---

## 5. The run lifecycle (end-to-end, as coded)

1. **Enqueue** — `POST /v1/runs` validates the body with Zod
   ([post.type.ts](../src/apps/api/routes/v1/runs/post/post.type.ts)), generates a
   `runId` (`randomUUID`), adds a `start-run` job to the `runs` queue, returns
   `202 { runId }`. ([post/index.ts](../src/apps/api/routes/v1/runs/post/index.ts))

2. **Runs worker** ([worker/index.ts:179](../src/orchestrator/worker/index.ts#L179)) —
   loads the workflow via `getWorkflow(workflowId)`, emits `run.started`, finds the
   **single entry node** (`wf.entry`), and enqueues it on the `nodes` queue.
   *Note: only one entry node is supported* (`wf.nodes.find(n => n.id === wf.entry)`),
   not the multi-entry fan-out the docs describe.

3. **Nodes worker** ([worker/index.ts:232](../src/orchestrator/worker/index.ts#L232)) —
   for each node job:
   - `resolveExecutor(kind)` → executor function (see §6).
   - Emits `node.started`.
   - Builds an `ExecutorContext` (see §7).
   - Runs the executor through a **pattern-detection adapter** (see §6.1).
   - Normalizes the return into a `Result`. If `isErr` → `throw` (→ BullMQ retry).
     If ok → emit `node.finished`, then call `advanceWorkflow(...)`.

4. **Advance** ([orchestrator/runner](../src/orchestrator/runner/index.ts)) — finds
   `edges` where `from === nodeId`; enqueues each successor with
   `input = { ...input, sessionId, prevOutput: output }`. If a node's output has a
   `target` field (router nodes), **only the matching edge is followed**. If no
   successors → emit `run.finished`.

5. **Stream** — client's SSE connection subscribes to `run:{runId}:events` via the
   event bus and relays every event.

Event types actually emitted: `run.started`, `node.started`, `node.finished`,
`run.finished`, and `token` (streamed LLM tokens). See
[shared/events/eventBus.ts](../src/shared/events/eventBus.ts) and
[types/events.ts](../src/types/events.ts).

---

## 6. Executor resolution ([executors/index.ts](../src/executors/index.ts))

The registry is a **nested object**, not a flat map:

```ts
executorRegistry = { nodes, tools, memory }
```

`resolveExecutor(kind)` ([worker/index.ts:23](../src/orchestrator/worker/index.ts#L23))
**always prepends `"nodes"`**:

```ts
const parts = ["nodes", ...kind.split(".")]; // walk registry
```

So `kind: "agents.reasoning"` → `registry.nodes.agents.reasoning`, and
`kind: "system.guardPolicy"` → `registry.nodes.system.guardPolicy`.

**Consequence (important for anyone extending this):** only executors under
`registry.nodes.*` are usable as **graph node kinds**. `tools.*` and `memory.*` are
**not** directly resolvable as workflow nodes — they are invoked *internally* (tools by
the reasoning node, memory by direct import). See gap G2.

Node kinds that actually resolve today (under [executors/nodes](../src/executors/nodes/)):

| kind | Executor | File |
|------|----------|------|
| `system.guardPolicy` | input guard | [nodeGuardPolicy](../src/executors/nodes/system/nodeGuardPolicy/index.ts) |
| `system.noop` | pass-through | [nodeNoop](../src/executors/nodes/system/nodeNoop/index.ts) |
| `system.router` | branch selector (emits `target`) | [nodeRouter](../src/executors/nodes/system/nodeRouter/index.ts) |
| `agents.reasoning` | LLM + tools | [reasoning](../src/executors/nodes/agents/reasoning/index.ts) |

> **Divergence:** docs list `tools.apicall` and `tools.chatModels.*` as node kinds and
> call the router "planned." In reality the router **exists and works**, and those
> `tools.*` entries are **not** resolvable as nodes.

### 6.1 Legacy pattern-detection shim

The worker wraps every call in `executeWithPatternDetection(...)`
([worker/index.ts:44](../src/orchestrator/worker/index.ts#L44)), which uses
[shared/executor-pattern](../src/shared/executor-pattern/index.ts) to detect "old" vs
"new" executor signatures and adapt them. This is **backward-compat tech debt** — all
current executors are the "new" `(input, ctx, config) => Result` shape, so the adapter
is dead weight and a source of complexity. Candidate for removal (see G6).

---

## 7. ExecutorContext — dependency injection that's half-wired

Shape defined in
[executor-context.type.ts](../src/shared/executor-context/executor-context.type.ts);
built per-node in the worker
([worker/index.ts:252](../src/orchestrator/worker/index.ts#L252)).

**Critical reality check:** the worker injects **stub** implementations for three of the
advertised dependencies:

| ctx field | What the worker actually injects | File |
|-----------|----------------------------------|------|
| `ctx.models` | `{ getModel: () => null, listModels: () => [] }` | [worker/index.ts:118](../src/orchestrator/worker/index.ts#L118) |
| `ctx.metrics` | all methods are `() => {}` no-ops | [worker/index.ts:126](../src/orchestrator/worker/index.ts#L126) |
| `ctx.memory` | all methods return `[]`/`null`/`{}` | [worker/index.ts:165](../src/orchestrator/worker/index.ts#L165) |
| `ctx.logger` | **real** Pino logger | ✅ |
| `ctx.redis` | **real** ioredis client | ✅ |
| `ctx.emitEvent` | **real** — publishes to event bus | ✅ |
| `ctx.config` | **real** — env-derived runtime config | ✅ |

So the reasoning node **does not use `ctx.memory` or `ctx.models`**. Instead it imports
the real implementations directly:

- Memory: `import { getLastMessages, pushMessage } from "@/shared/memory/sessionStore"`
  and `getSessionSummary/setSessionSummary` from `sessionSummary`.
- Models: `executorRegistry.tools.chatModels[config.chatModel]`.

This works, but it means the DI abstraction the architecture doc sells is **bypassed**,
`ctx.memory/models/metrics` are misleading dead stubs, and **no metrics are recorded at
all** despite `tiktoken` being a dependency. See gaps G3, G5.

---

## 8. The reasoning node in depth ([reasoning/index.ts](../src/executors/nodes/agents/reasoning/index.ts))

This is the heart of the system. Flow:

1. **Validate** input with Zod → `INVALID_INPUT` err (retryable:false) on failure.
2. **Resolve model** from `executorRegistry.tools.chatModels[config.chatModel]`
   (e.g. `"deepseek.chat"`) → `CONFIG_ERROR` if unknown.
3. **Persist** the user message immediately (`pushMessage`).
4. **Load context**: last N messages (`getLastMessages(memoryConfig.maxMessages)`) + the
   session summary JSON. Filters out legacy `SUMMARY::`/`Recap:` lines, reverses to
   chronological, keeps the **last 10** for the prompt.
5. **System prompt** assembly: base persona + session-behavior rules + optional
   `dependencies` (essential summary keys) + the **JSOC** output-contract prompt
   (`parseJsoc.prompt`).
6. **Ack handling**: short replies ("yes"/"ok"/"no") are classified and the last
   assistant utterance is injected so the model continues the prior flow.
7. **Tool hydration**: each configured tool becomes a LangChain `DynamicStructuredTool`
   (if it has a `schema`) or `DynamicTool`. Handlers resolve from
   `executorRegistry.tools[t.name] || executorRegistry.tools[t.type]`.
8. **Inference**:
   - **No tools** → `model.stream(...)`, emitting each token via `ctx.emitEvent("token", …)`.
   - **Tools present** → `model.invoke(...)` then a **tool-calling loop**
     (max `ctx.config.maxToolLoops ?? 3`) reading the normalized `result.tool_calls`
     (`{ name, args, id }`), invoking handlers via `ctx.tools`.
9. **Structured output** (Phase 4): validate the reply against the node's output
   schema via `extractStructured` ([helpers/structuredOutput](../src/shared/helpers/structuredOutput/index.ts)).
   Default schema = **JSOC** (`jsoc-1`: `{ v, reply, summary }`, summary must
   include `phase` + `intent`); override with `config.outputSchema` (a JSON-schema
   descriptor). On invalid output it **repairs once** (re-invoke without tools,
   validation error in-prompt), then fails with a non-retryable `validationError`
   (no more silent text fallback).
10. **Persist** assistant message + merge the summary via `ctx.memory`.
11. **Validate output** with Zod, return `ok({ reply, summary })`.

**Output schema.** JSOC is just the default of a general mechanism — any node
can declare a zod `outputSchema` and the runtime validates/repairs against it.
The `parseJsoc.prompt` is still used to instruct the model toward the JSOC shape.

---

## 9. Session memory ([shared/memory](../src/shared/memory/))

Two independent Redis structures per session:

**Messages** — [sessionStore](../src/shared/memory/sessionStore/index.ts)
- Key: `session:{id}:messages`, a Redis **LIST**.
- `pushMessage`: `LPUSH` then `LTRIM 0 maxLen-1` (**default `maxLen = 20`**) then
  `EXPIRE ttlSec` (**default 3600s = 1 hour**).
- `getLastMessages(id, n=20)`: `LRANGE 0 n-1`.
- `replaceMessage`: tagged single-slot replace (used for authoritative summary lines).

**Summary** — [sessionSummary](../src/shared/memory/sessionSummary/index.ts), a JSON blob.

> **Memory limits (honest as of Ticket 1.4):** the stored list is capped at
> `memoryConfig.maxMessages` (default **20**) with a TTL of `memoryConfig.ttlSeconds`
> (default **3600s / 1h**), both in one place ([memory/config.ts](../src/shared/memory/config.ts))
> and overridable via `MINT_MEMORY_MAX_MESSAGES` / `MINT_MEMORY_TTL_SECONDS`. The old
> per-workflow `memoryLimit` (which claimed 1000–2000 but was always a no-op) has been removed.

---

## 10. Models & tools

**Chat models** ([executors/tools/chatModels](../src/executors/tools/chatModels/index.ts)):
LangChain adapters for [deepseek](../src/executors/tools/chatModels/deepseek/chat.ts),
[openai](../src/executors/tools/chatModels/openai/chat.ts), and
[claude](../src/executors/tools/chatModels/claude/chat.ts). Multi-model **is real today**
(docs said "DeepSeek only / multi-model planned").

**Tools** ([executors/tools](../src/executors/tools/index.ts)):
- `apicall` ([tools/apicall](../src/executors/tools/apicall/index.ts)) — HTTP calls via
  [helpers/apiDispatch](../src/shared/helpers/apiDispatch/index.ts). Supports URL
  templating like `${{fromAI(category)}}` and a `dataKey` to extract a field (see the
  salesbot config, [salesbot/index.ts](../src/workflows/momo/salesbot/index.ts)).
- `check` ([tools/check](../src/executors/tools/check/index.ts)).

Helpers worth knowing: [resolveToolDynamic](../src/shared/helpers/resolveToolDynamic/index.ts),
[zodSchemaRebuilder](../src/shared/helpers/zodSchemaRebuilder/index.ts) (JSON-schema →
Zod for tool args), [lcToText](../src/shared/helpers/lcToText/index.ts),
[trimMemory](../src/shared/helpers/trimMemory/index.ts).

---

## 11. Registered workflows ([workflows/index.ts](../src/workflows/index.ts))

| id | Entry | File |
|----|-------|------|
| `momo.salesbot` | `system.guardPolicy` → `agents.reasoning` | [momo/salesbot](../src/workflows/momo/salesbot/index.ts) |
| `business.onboarding` | — | [momo/onboarding](../src/workflows/momo/onboarding/index.ts) |
| `joker.chatbot` | — | [joker](../src/workflows/joker/index.ts) |
| `deepseek.reasoning` | — | [deepseek](../src/workflows/deepseek/index.ts) |

Workflow schema (`schemaWorkflow`) is in
[workflowRegistry.type.ts](../src/workflows/workflowRegistry.type.ts). Edges use
**`{ from, to }`**. `registerWorkflow` also structurally validates each workflow
at boot (`validateWorkflow`): unique node ids, entry is a declared node, and
every edge references a declared node.

---

## 12. Result type & error contract

[shared/result](../src/shared/result/index.ts) provides `ok`/`err`/`isErr`. Executor
errors are created via `createExecutorError(code, message, { nodeId, retryable, cause })`
([executor-error.type.ts](../src/shared/executor-context/executor-error.type.ts)). Codes
seen in use: `INVALID_INPUT`, `INVALID_OUTPUT`, `CONFIG_ERROR`, `INTERNAL_ERROR`. The
`retryable` flag is set but **not honored by the worker** (G1).

---

## 13. As-built vs documented — divergence summary

| # | Docs claim | Reality |
|---|-----------|---------|
| D1 | Router/branching "planned" | **Implemented** (`system.router` + `target` edge filtering). |
| D2 | "DeepSeek only", multi-model planned | **DeepSeek + OpenAI + Claude** adapters exist. |
| D3 | ~~Edges `{ source, target }`~~ | Resolved — docs and code both use `{ from, to }`; validated at registration. |
| D4 | `ctx.memory`/`ctx.models` are the DI path | Worker injects **stubs**; real code uses **direct imports**. |
| D5 | `GET /v1/runs/:id` status endpoint | Not wired; no run-status store. |
| D6 | Session TTL 24h, larger history | **20 messages, 1h TTL**. |
| D7 | Metrics/observability | `ctx.metrics` is a **no-op stub**; nothing recorded. |
| D8 | `tools.apicall` etc. are node kinds | Only `nodes.*` resolve as node kinds. |
| D9 | Multi-entry workflows | Single `wf.entry` node only. |

---

## 14. Prioritized improvement backlog

Ordered by value ÷ effort. IDs referenced above.

### Correctness
- **G1 — Honor `retryable`.** The worker throws on every err result, so `retryable:false`
  errors (bad input, config) still retry 5× with backoff — wasted work and delayed
  failures. In [worker/index.ts:279](../src/orchestrator/worker/index.ts#L279), if
  `result.error.retryable === false`, emit a terminal `run.failed`/`node.failed` and
  **do not throw** (or use BullMQ `UnrecoverableError`).
- **G9 — Emit a failure event.** On terminal failure the client's SSE stream currently
  just goes quiet (no `run.failed` event is defined/emitted). Add `run.failed` to
  [types/events.ts](../src/types/events.ts) and emit it so clients can react.

### Consistency / tech debt
- **G3 — Resolve the DI split.** Either (a) wire the real `sessionStore`/`sessionSummary`
  and `chatModels` into `ctx.memory`/`ctx.models` and refactor the reasoning node to use
  them, or (b) delete the stub `createModelsRegistry`/`createMemoryStore`/
  `createMetricsCollector` and the corresponding `ExecutorContext` fields. Right now
  they're actively misleading.
- **G6 — Remove the old/new pattern shim** ([executor-pattern](../src/shared/executor-pattern/))
  once you confirm all executors are the `(input, ctx, config)` shape (they are). Deletes
  a whole indirection layer in the hot path.
- **G2 — Unify executor resolution.** `resolveExecutor` hard-prepends `"nodes"`, making
  the `tools`/`memory` branches of the registry unreachable as node kinds. Either make
  resolution use the full `kind` path (so `tools.*`/`memory.*` can be nodes) or document
  that graph nodes are `nodes.*`-only and drop the confusion.

### Observability
- **G5 — Implement metrics.** `tiktoken` is a dependency but unused. Wire real token
  counting + latency in `ctx.metrics` (or via a Pino child logger) so
  `08-OBSERVABILITY.md` reflects reality.

### Durability / product
- **G4 — Persist run status.** Add a `run:{id}:status` record in Redis (queued → running →
  finished/failed + final output) and implement `GET /v1/runs/:id`. Without it, a client
  that connects to SSE *after* `run.finished` gets nothing.
- **G7 — Reconcile memory bounds. (Resolved, Ticket 1.4.)** The store cap and TTL now come
  from one place ([memory/config.ts](../src/shared/memory/config.ts): `maxMessages`,
  `ttlSeconds`, env-overridable); the no-op `memoryLimit` workflow config was removed. A
  richer per-workflow memory *policy* remains deferred to Phase 3.
- **G8 — Multi-entry / parallel start.** The runs worker only enqueues `wf.entry`. If
  parallel workflows are a goal, enqueue all entry nodes (or all in-degree-0 nodes).

### Hygiene
- Set `package.json` `name`/`description` to `mint-ai` (currently `vAgent_v2`, empty desc).
- Decide whether API and worker should be separate processes in prod; the current
  `import "@/orchestrator/worker"` in the API entry couples them.
- Update `docs/01–10` (or supersede with this file) to remove the divergences in §13.

---

## 15. Where to start reading (for a new contributor)

1. [workflows/momo/salesbot/index.ts](../src/workflows/momo/salesbot/index.ts) — a real
   workflow definition (nodes, edges, tool configs).
2. [orchestrator/worker/index.ts](../src/orchestrator/worker/index.ts) — the run/node
   execution loop.
3. [orchestrator/runner/index.ts](../src/orchestrator/runner/index.ts) — graph traversal.
4. [executors/nodes/agents/reasoning/index.ts](../src/executors/nodes/agents/reasoning/index.ts)
   — LLM + tools + memory + JSOC.
5. [shared/memory/sessionStore/index.ts](../src/shared/memory/sessionStore/index.ts) &
   [shared/events/eventBus.ts](../src/shared/events/eventBus.ts) — state + streaming.
