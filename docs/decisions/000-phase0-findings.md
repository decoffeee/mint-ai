# 000 — Phase 0 Findings (Discovery & Verification)

**Status:** Complete
**Date:** 2026-07-07
**Purpose:** Per the V2 Build Specification §4, verify or correct every claim the spec made about the codebase *before* changing any code. The spec was written from a description of the repo, not the code, so some claims are approximate. Each is marked ✅ confirmed or ❌ corrected below, with the real code quoted.

> Convention note: line numbers reference the repository state at the Phase 0 baseline commit. They will drift as Phase 1 lands; treat the quoted code as authoritative over the numbers.

---

## 1. Spec claims — verification table

### ✅ Worker throws on every non-ok executor result (claimed ~line 279)
`src/orchestrator/worker/index.ts` — the nodes worker checks the normalized result and unconditionally throws on error:

```ts
// ~:279
if (isErr(result)) {
  logger.error({ event: "node.failed", /* ... */ error: result.error }, "Node execution failed with error result");
  throw result.error; // let BullMQ retry     (~:292)
}
```

There is also an outer `try/catch` (~:323–337) that logs `node.failed` and re-`throw`s. **Every error path throws → BullMQ always retries, up to 5 attempts, regardless of the error's `retryable` flag.** This is the top bug (Ticket 1.1).

### ✅ Result / error types — `retryable` already exists but is never consulted
- Success/error container: class-based `Ok`/`Err` in `src/shared/result/` (`ok()`, `err()`, `isErr()`).
- Error shape: `ExecutorError` interface in `src/shared/executor-context/executor-error.type.ts:27-72`. It **already has** `retryable?: boolean` (`:61`) and `retryDelayMs?` (`:66`).
- `createExecutorError()` (`:77-100`) defaults `retryable` from `isRetryableError(code)` (`:105-113`) — only `DEPENDENCY_ERROR | TIMEOUT | TOOL_ERROR | RATE_LIMIT` are retryable; `INVALID_INPUT`, `CONFIG_ERROR`, etc. default to non-retryable.
- **Nothing in the worker reads `retryable`.** The metadata is computed and discarded. `isRetryableError` / `getDefaultRetryDelay` / `toExecutorError` are effectively dead helpers.
- ⚠️ Extra: the code emits `"INVALID_OUTPUT"` in executors, which is **not** in the `ExecutorErrorCode` union (`:10-25`) — it survives only because the union ends in `| string`, and `getDefaultRetryDelay` has no entry for it (falls through to `?? 1000`, `:135`).

### ✅ Stub DI; executors bypass `ctx`
`src/orchestrator/worker/index.ts:118-176` builds the ExecutorContext with **no-op stubs**:
- `createModelsRegistry()` → `getModel: () => null`, `listModels: () => []`
- `createMetricsCollector()` → every method is an empty `() => {}`
- `createMemoryStore()` → `getSessionMessages: async () => []`, etc.

Executors bypass these entirely via direct imports:
- `src/executors/nodes/agents/reasoning/index.ts:14` → `getLastMessages, pushMessage` from `@/shared/memory/sessionStore`
- `reasoning/index.ts:26-29` → `getSessionSummary, setSessionSummary` from `@/shared/memory/sessionSummary`
- `reasoning/index.ts:15` → `executorRegistry` (used to reach `tools.chatModels` and tool handlers)
- `src/executors/nodes/system/nodeRouter/index.ts:6` → `getSessionSummary`

`ctx.isCancelled` is defined (`create-context.ts`) but **never called** by any executor. Token budget (`maxTokensPerRun`, `TOKEN_BUDGET_EXCEEDED`) is plumbed into config types but never enforced. (Wiring real DI is Phase 3, not Phase 1.)

### ❌ `memoryLimit` read nowhere — CORRECTED
It **is** read, but is **ineffective**. `src/executors/nodes/agents/reasoning/index.ts:207`:

```ts
const stored = config?.memoryLimit
  ? await getLastMessages(sessionId, config?.memoryLimit ?? 200)
  : /* ... */;
```

However `pushMessage` hard-caps the Redis list at `maxLen = 20` on every write (`src/shared/memory/sessionStore/index.ts:24` + `ltrim(key, 0, maxLen - 1)`), and reasoning further slices to the last ~10 messages (`:218`). So no matter what `memoryLimit` says, at most ~20 messages exist and ~10 are used. `memoryLimit` appears in: all 4 workflow defs (salesbot `1000`, deepseek `2000`, onboarding `20`, joker `1500`), `reasoning/index.ts:132,207`, and docs (`04-WORKFLOWS.md`, `10-REFERENCE.md`, `08-OBSERVABILITY.md`, `SYSTEM-INTERNALS.md`, `joker/WORKFLOW.md`, `joker/QUICK_START.md`). Ticket 1.4 replaces it with honest config.

### ✅ Edge shape is `{from, to}` in code; docs use `{source, target}`
- Code: `src/workflows/workflowRegistry.type.ts:10-13` defines `schemaWorkflowEdge = { from, to }`; consumed in `src/orchestrator/runner/index.ts:46-49` (`e.from === nodeId` … `e.to`); all 4 workflow defs use `{from, to}`. The dead parallel schema `src/types/schema.ts` also uses from/to but with `.uuid()` ids.
- Docs using the wrong `{source, target}`: `docs/01-OVERVIEW.md`, `docs/04-WORKFLOWS.md`, `docs/SYSTEM-INTERNALS.md`. Ticket 1.3 normalizes on `{from, to}` and fixes docs.

### ✅ Legacy pattern-detection shim wraps every call; all executors are the new shape
`src/orchestrator/worker/index.ts:44-115` (`executeWithPatternDetection`) wraps every execution. It calls `detectExecutorPattern(executor)` (`src/shared/executor-pattern/detector.ts:29`), which classifies by **arity** (`length >= 2 → "new"`, `=== 1 → "old"`). No executor in the codebase has arity 1, so the `"old"` branch and `adaptOldExecutorToNew` never fire. The worker's `if (pattern === "new" || "unknown") {...} else {...}` branches (`:81-87`) are **byte-identical** (both `await executableFunc(input, ctx, config)`). `normalizeExecutorOutput` (`:53`) also creates a **third** duck-typed `{ isOk, isErr, value }` Result shape competing with the class-based `Ok`/`Err`. Deleting the shim (Ticket 1.2) touches: the whole `src/shared/executor-pattern/` dir, worker imports `:11-16`, the helper block `:44-115`, and the call site `:270`.

### ✅ `GET /v1/runs/:id` unwired; SSE after `run.finished` yields nothing
- No run-status route exists. `src/apps/api/routes/v1/index.ts:15` maps `runs.get` to `routeRunsStream` — a dead alias of the SSE route, not a status endpoint.
- Events use Redis pub/sub with **no replay** (`src/shared/events/eventBus.ts`); `subscribe()` doesn't even `await` the Redis `SUBSCRIBE` (`:37`). A client that connects after the run finished receives nothing, because pub/sub has no history. (Fixed in Phase 3 via persisted events; not Phase 1.)

### ✅ Test setup
One test file: `src/tests/sessionStore.test.ts` — a single case against a **real Redis** (no mocks). There was **no `test` script** in package.json. Phase 0 added `"test": "vitest run"` plus a `vitest.config.ts` (the repo had none, so the alias `@/*` didn't resolve under vitest and even the one test couldn't run).

### ✅ BullMQ retry config
`src/orchestrator/queue/index.ts:8-26` — **both** queues (`runs`, `nodes`) use `attempts: 5`, `backoff: { type: "exponential", delay: 1000 }`, `removeOnComplete: true`, `removeOnFail: false` (failed jobs accumulate in Redis indefinitely).

### ✅ API + worker run in one process
`src/apps/api/index.ts:9` does `import "@/orchestrator/worker/index";` — importing that module instantiates both BullMQ workers at module scope, so the API and both workers share one Node process. `src/apps/worker/index.ts` **does not exist**; the `dev-worker` / `dev-api` npm scripts are broken (they misuse `tsx -r` to *preload* a module rather than run it, and omit `tsconfig-paths/register`). Only `npm run dev` works. (Process split is Phase 3 §8.)

---

## 2. Additional confirmed defects NOT in the spec

Per spec §0 rule 2 ("when reality diverges, stop and report — do not silently adapt"), these are real bugs found during Phase 0 that the spec did not mention. **They are NOT being fixed in Phase 1** unless the maintainer approves adding tickets — they are recorded here for triage. Several are relevant to the durable-runtime goal (a run can't be "honestly observable" if its tools silently no-op).

1. **Tool handlers invoked with the wrong argument positions.** Reasoning invokes tool handlers with 2 args — `handler(input, toolConfigMap[name])` (`src/executors/nodes/agents/reasoning/index.ts:278,283,324`) — but tool executors are `(input, ctx, config)` (`src/executors/tools/apicall/index.ts:26`). So the tool config lands in the `ctx` position and `config` is `undefined`; `toolApiCall` then sees `config?.url === undefined` → returns `CONFIG_ERROR`. **Tools invoked through reasoning are broken as written.**

2. **Tool-call loop coupled to OpenAI wire format.** The loop gates on `result.additional_kwargs?.tool_calls` and reads `call.function.name` / `JSON.parse(call.function.arguments)` (`reasoning/index.ts:315-321`). LangChain's `ChatDeepSeek` / `ChatAnthropic` surface normalized tool calls on `result.tool_calls` (`.name` / `.args`). The loop likely never fires for DeepSeek or Claude — i.e. every registered workflow (all `deepseek.chat`) probably never actually calls its tools.

3. **`run.failed` is never emitted anywhere.** No worker/runner/executor path emits it, yet `/chat`, `/deepseek`, and `/onboarding` all subscribe for it. Failures surface only via the 60s HTTP timeout (`/chat`, `/deepseek`); `/onboarding` has **no timeout at all** (`src/apps/api/routes/v1/runs/chat/index.ts:34`) → a failing run hangs the HTTP request and leaks the listener forever. *(Ticket 1.1 begins emitting `run.failed`, which incidentally makes these endpoints fail fast — a welcome side effect, but the endpoints' own cleanup is out of Phase 1 scope.)*

4. **Guard verdict never enforced.** `nodeGuardPolicy` returns `{ allow: false, reason }` for long input, but `advanceWorkflow` never inspects `allow` — it follows edges unconditionally (`src/orchestrator/runner/index.ts`). The guard is decorative; its threshold is a hardcoded `> 200` chars (docs claim a configurable 5000).

5. **PUT / PATCH / DELETE silently execute as POST.** `apiDispatch.put/patch/delete` are stubs returning `undefined` (`src/shared/helpers/apiDispatch/index.ts:55-57`), and `toolApiCall` falls back `?? apiDispatch.post(...)`, so those verbs run as POST (DELETE even sends a body). `apiDispatch/index.ts` also has stray dead lines: `2;` (`:12`) and `console.log;` (`:28`).

6. **Config-key mismatch: `maxToolLoops` vs `maxToolIterations`.** Reasoning reads `ctx.config.maxToolLoops` but the worker's `createRuntimeConfig` sets `maxToolIterations` (`src/orchestrator/worker/index.ts:159`). So `VAGENT_MAX_TOOL_ITERATIONS` is dead and the tool loop is always the hardcoded default of 3.

7. **`deepseek.reasoner` is a lie.** Both `deepseek.chat` and `deepseek.reasoner` map to the same `toolDeepseekChat` instance (`src/executors/tools/chatModels/index.ts:11-12`), so the "reasoner" variant never uses the reasoner model.

8. **`resolveExecutor` hardcodes the `"nodes"` prefix** (`src/orchestrator/worker/index.ts:32`, `["nodes", ...kind.split(".")]`). Consequently `executorRegistry.tools.*` and `.memory.*` are **unreachable as workflow node kinds**, even though docs advertise `tools.apicall`, `memory.session.fetch`, `memory.session.update` as node kinds. Also: docs say `system.noop` but the registry key is `nodeNoop`; docs say `agents.router` but the real kind is `system.router`.

---

## 3. Acceptance

Every spec claim in §4 of the build spec is marked ✅/❌ above with quoted code. The one correction (❌ `memoryLimit`) is documented with the real behavior. Eight additional defects are flagged for maintainer triage and are explicitly out of Phase 1 scope. Phase 1 proceeds with Tickets 1.1–1.5 as planned.
