# Gotchas & known bugs — READ before touching orchestration or reasoning

These are verified issues in the current code (found by adversarial review).
They are documented, not all fixed. Don't build on top of the broken ones, and
don't repeat the naming mistakes.

## ✅ Fan-out & idempotency (FIXED — safe to use)

Fan-out now works. `advanceWorkflow` **reserves** `pending` (increments by the
successor count) BEFORE enqueuing any successor (`src/orchestrator/runner/index.ts`),
so a child cannot decrement the counter to 0 before its siblings are counted —
`run.completed` fires exactly once, after every branch finishes. Proven by
`src/orchestrator/runner-pending.test.ts` (deterministic) and
`src/orchestrator/fanout.test.ts` (real worker, A→B/A→C).
`completeNode` is now conditional and returns whether it flipped the row; the
worker only advances when it did, and `startNode` never reopens a completed node
— so a duplicate/stalled BullMQ redelivery can't double-decrement `pending`.
Multi-branch and router graphs are safe (including under multiple worker
processes / horizontal scaling).

## ✅ Fixed in Tier 1 (was silent-wrong; now correct + tested)

- **Custom `outputSchema` works.** The reasoning node instructs the model with a
  prompt derived from the resolved schema (`describeOutputSchema`) — JSOC only by
  default. A custom `outputSchema` is now communicated and validated.
- **PUT/PATCH/DELETE really use their verb** (`apiDispatch` implements them;
  apicall returns CONFIG_ERROR for an unsupported method — no silent POST).
- **`config.temperature` is honored** via the lazy chatModels factory
  (`chatModels/factory.ts`, cached per (key, temperature)). `deepseek.reasoner`
  now uses the reasoner model, and importing the registry no longer needs keys.
- **Token metrics are real.** Reasoning calls `ctx.metrics.recordTokens` from
  `usage_metadata`; `runs.tokens_used` is populated and `maxTokensPerRun` is
  enforced (`TOKEN_BUDGET_EXCEEDED`).
- **`${{fromAI}}` values are URL-encoded** when substituted into the url (still
  needs `config.schema` to declare the field).
- **LLM/network failures are retryable** — reasoning maps model throws to
  `providerError` so a transient outage is retried.

## ✅ Fixed in Tier 2 (was permanent-hang; now healed + tested)

- **The reconciler now heals orphaned `running` runs**, not just `queued` ones
  (`src/orchestrator/reconciler/index.ts`). `reconcileRunningRuns` finds
  `running` runs with **no live BullMQ job**, recomputes the resume frontier
  from durable `run_nodes` + the graph (`computeResumeFrontier`) — a fresh run's
  entry, an interrupted `running`/`failed` node, or a completed node's
  un-started successor (lost enqueue) — rebuilds the Redis `pending`/`visited`
  counters to match, and re-enqueues the frontier. A fully-completed run whose
  final completion was lost is force-completed. It only acts when nothing is in
  flight, so it never races real work (and BullMQ's own stalled-job redelivery
  still covers jobs that *were* picked up). Proven end-to-end through the real
  worker in `reconciler-e2e.test.ts`.

- **Streaming emits CLEAN reply text**, not raw JSOC JSON. The no-tools path
  feeds the raw stream through `JsocReplyStreamer`
  (`src/shared/helpers/parseJSOC/replyStream.ts`), which reveals only the decoded
  `reply` string over SSE `token` events. It locates `reply` with a
  string/escape/brace-depth-aware scan (only a DEPTH-1 key matches), so an escaped
  `\"reply\"` in another field's value or a nested `reply` key can't mis-lock;
  tolerant of chunk boundaries splitting the key/quote/escape. A custom
  `outputSchema` suppresses per-token events (no single reply field); the caller
  reads the validated object from the result.

- **Sync endpoints are race-free.** `/chat`, `/deepseek`, `/onboarding` now go
  through `awaitRunOutcome` (`src/apps/api/runOutcome.ts`): subscribe live with an
  **awaited** `eventBus.subscribeAndWait` (SUBSCRIBE is active before we wait),
  then **read durable run state** so a run that finished before/while subscribing
  still resolves (from Postgres, not a missed live event), bounded by a timeout
  (`/onboarding` can no longer hang forever — returns 504). All three read the
  terminal `run.output` (`{reply, summary}`; reasoning is the last node).

- **`zodSchemaRebuilder` validates the full descriptor**, recursively: primitives,
  `enum`, `array` (with `items`), and nested `object`
  (`src/shared/helpers/zodSchemaRebuilder`). Non-primitive fields no longer
  degrade to `z.any()`. Unknown-key handling is LENIENT by default (stripped);
  set node config `outputStrict: true` to reject unknown keys in `outputSchema`
  output (opt-in — strict can fail a run a lenient schema would have passed).
  Tool-arg schemas stay lenient. Now matches what `describeOutputSchema` prompts.

## 🟡 Naming & wiring traps
- Edges are **`{ from, to }`**, never `{ source, target }`.
- A node **kind is the dotted registry path** under `nodes`. The noop node's kind
  is **`system.nodeNoop`** (key `nodeNoop`), not `system.noop`.
- **Tools/memory are not node kinds.** `tools.apicall`, `memory.session.fetch/update`
  can't be used in `nodes[].kind` — the resolver only walks `nodes`.
- **BullMQ job ids cannot contain `:`** — use `__` (e.g. `runId__nodeId`).
- `"INVALID_OUTPUT"` is now a declared `ExecutorErrorCode` (non-retryable,
  distinct from `INVALID_INPUT`) — use it for output-schema failures.

## 🟡 API / endpoint issues
- Sync endpoints (`/chat`, `/deepseek`, `/onboarding`) are fixed — see
  `awaitRunOutcome` under "Fixed" above. The SSE `/stream` (`/events`) route now
  awaits the subscribe (`subscribeAndWait`) before replaying, closing its event-
  loss window. `eventBus.subscribe` (plain, fire-and-forget SUBSCRIBE) still
  exists — use `subscribeAndWait` whenever a missed event would matter.
- `GET /v1/runs/:id` reports `tokensUsed` — now real (see token metrics above).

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

## 🟢 Dead code
Removed: `src/types/events.ts`, `src/dev/testEmit.ts`, `src/scripts/enqueue-dummy.ts`,
`tryParseJsoc`, `src/shared/helpers/trimMemory/`, `replaceMessage` in sessionStore.

Still dead but LEFT (low-value / shared-type churn): unset `RuntimeConfig` fields
never read — `defaultSystemPrompt` (set to `undefined`), `maxDurationPerRun`,
`sessionMemoryLimit`, `sessionTtl`, `allowedApiHosts`, `requestTimeoutMs`, `custom`.
NOTE: `ctx.metrics` and `maxTokensPerRun`/`nodeEnv` are NO LONGER dead — Tier 1
wired token metrics + budget enforcement. Don't delete them.

## ✅ What IS solid (don't "fix" these)
- The executor contract, Zod I/O validation, and the registry.
- Retry decision logic (`decideFailure`/`shouldRetry`) — well tested.
- Tool-calling actually fires (passing `tools` to `invoke` binds them for
  DeepSeek/OpenAI/Anthropic; the loop reads normalized `result.tool_calls`).
- Durable schema, run-state transitions, event persistence & seq ordering.
- Retrofit-proof columns (`owner_id`/`scope_id`/`parent_run_id`/`waiting`).
