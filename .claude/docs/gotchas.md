# Gotchas & known bugs — READ before touching orchestration or reasoning

These are verified issues in the current code (found by adversarial review).
They are documented, not all fixed. Don't build on top of the broken ones, and
don't repeat the naming mistakes.

## 🔴 Correctness bugs (real; will corrupt behavior)

### Fan-out join fires `run.completed` early
`src/orchestrator/runner/index.ts` — `advanceWorkflow` enqueues successors (in
the loop) and only calls `addPending(enqueued)` **after** the loop. A fast child
(separate worker process) can complete and `decrPending` to 0 before its siblings
are counted → `run.completed` emitted with partial output; siblings run after
"done". **Any workflow where a node has ≥2 successors that don't route is
affected.** Until fixed: keep graphs linear or router-branched (exactly one live
successor per node). Fix = reserve `pending` (increment by successor count)
*before* enqueuing.

### `nodesWorker` has no idempotency guard
`src/orchestrator/worker/index.ts` — `completeNode` is unconditional and
`advanceWorkflow` always decrements `pending`. A duplicate node-job delivery
(BullMQ stalled-job recovery) double-decrements → premature completion. Fix =
make `completeNode` a conditional transition and only advance when it flipped.

### Reconciler only heals `queued` runs
`src/orchestrator/reconciler/index.ts` — it re-enqueues runs stuck in `queued`,
but a crash between `markRunning` (→ `running`) and the entry enqueue, or a lost
mid-graph node job, leaves a `running` run with no job that is never healed →
permanent hang.

### Custom `outputSchema` on reasoning doesn't work
`src/executors/nodes/agents/reasoning/index.ts` — the JSOC prompt
(`parseJsoc.prompt`) is appended to the system prompt unconditionally, so the
model always emits JSOC. A configured custom `outputSchema` then fails validation
(model didn't produce that shape) → repair → non-retryable failure. Use the
default JSOC `{reply, summary}`. To really support custom schemas, drive the
prompt from the resolved schema instead of hardcoding JSOC.

## 🟠 Silently-wrong behavior

- **PUT/PATCH/DELETE apicall tools run as POST.** `src/shared/helpers/apiDispatch/index.ts`
  — `put`/`patch`/`delete` are `() => {}` stubs; `apicall` falls back to POST.
  Only GET/POST are real.
- **`config.temperature` is a no-op.** LangChain providers use the constructor
  temperature (set in `src/executors/tools/chatModels/*`), not the invoke
  call-option the reasoning node passes. Change it on the model instance.
- **Token metrics are unwired.** No executor calls `ctx.metrics.recordTokens`;
  `runs.tokens_used` is always 0; `maxTokensPerRun` is never enforced. The
  comment in `services/metrics.ts` claiming enforcement is false.
- **`${{fromAI(x)}}` needs a schema and isn't URL-encoded.** Only resolves when
  the tool's `config.schema` declares `x`; the substituted value goes into the
  URL raw. Keep values simple; a plain DynamicTool (no schema) gets `{input}`, so
  `fromAI(x)` yields `""`.
- **Streaming emits raw JSOC JSON tokens.** The no-tools path streams the model's
  JSON output token-by-token to SSE `token` events, so a client sees
  `{"v":"jsoc-1","reply":"...` not clean text. Clean `reply` is only extracted
  after the stream.
- **`zodSchemaRebuilder` under-validates.** Only flat string/number/boolean;
  anything else becomes `z.any()` and extra keys are stripped, not rejected.
- **Reasoning wraps LLM/network errors as non-retryable.** Its catch-all returns
  `INTERNAL_ERROR` (retryable:false), so a transient provider outage is NOT
  retried. Prefer returning `providerError(...)` (retryable) for model failures.

## 🟡 Naming & wiring traps
- Edges are **`{ from, to }`**, never `{ source, target }`.
- A node **kind is the dotted registry path** under `nodes`. The noop node's kind
  is **`system.nodeNoop`** (key `nodeNoop`), not `system.noop`.
- **Tools/memory are not node kinds.** `tools.apicall`, `memory.session.fetch/update`
  can't be used in `nodes[].kind` — the resolver only walks `nodes`.
- **BullMQ job ids cannot contain `:`** — use `__` (e.g. `runId__nodeId`).
- `"INVALID_OUTPUT"` is used as an error code but isn't in the `ExecutorErrorCode`
  union (survives via `| string`). Prefer `validationError()`.

## 🟡 API / endpoint issues
- Sync endpoints `/chat`, `/deepseek`, `/onboarding` subscribe live-only for
  `run.completed` and `eventBus.subscribe` doesn't await the Redis `SUBSCRIBE`.
  With the process split, a fast run's completion can be missed → 60s timeout.
  `/onboarding` has no timeout → can hang forever. The SSE `/stream` (`/events`)
  route is safer (it replays from Postgres) but has a small subscribe-not-awaited
  window too.
- `GET /v1/runs/:id` reports `tokensUsed` — always 0 (see metrics above).

## 🟡 Tests
- **Not hermetic:** `npm test` needs Redis + Postgres running (`MINT_REDIS_URL`,
  `MINT_DATABASE_URL`). `vitest.config.ts` sets `fileParallelism:false` and shares
  one dev DB; `reconciler.test.ts` does `DELETE FROM runs WHERE status='queued'`
  on the shared DB.
- **The real BullMQ worker is never exercised by a test.**
  `orchestration.test.ts` hand-calls the lifecycle steps the worker *would*
  perform — so worker resolution, retry re-throw, and the fan-out timing bug are
  not covered. When you change orchestration, **drive a real run through both
  processes**, and test an actual fan-out graph.

## 🟢 Dead code (safe to delete; currently misleading)
`src/types/events.ts` (stale event names), `src/dev/testEmit.ts`,
`src/scripts/enqueue-dummy.ts` (broken), `tryParseJsoc`, `src/shared/helpers/trimMemory/`,
`replaceMessage` in sessionStore, the unwired `ctx.metrics` surface, and ~9 dead
`RuntimeConfig` fields (`maxTokensPerRun`, `nodeEnv`, `defaultSystemPrompt`,
`maxDurationPerRun`, `sessionMemoryLimit`, `sessionTtl`, `allowedApiHosts`,
`requestTimeoutMs`, `custom`).

## ✅ What IS solid (don't "fix" these)
- The executor contract, Zod I/O validation, and the registry.
- Retry decision logic (`decideFailure`/`shouldRetry`) — well tested.
- Tool-calling actually fires (passing `tools` to `invoke` binds them for
  DeepSeek/OpenAI/Anthropic; the loop reads normalized `result.tool_calls`).
- Durable schema, run-state transitions, event persistence & seq ordering.
- Retrofit-proof columns (`owner_id`/`scope_id`/`parent_run_id`/`waiting`).
