# mint-ai — Claude working guide

mint-ai is a graph workflow engine for AI agents (n8n-like, but code-defined).
A **workflow** is a directed graph of **nodes**; each node's `kind` maps to an
**executor** function. The flagship node `agents.reasoning` calls an LLM with
tool-calling, session memory, and schema-validated structured output. Runs are
durable (Postgres) and observable (event stream + SSE).

**Stack:** TypeScript · Fastify (API) · BullMQ + Redis (queue) · Postgres + kysely
(durable run state) · LangChain (DeepSeek/OpenAI/Anthropic) · Zod · Vitest.

---

## Run it (two processes + two datastores)

```bash
npm run redis-start                 # Redis
# Postgres must be running; MINT_DATABASE_URL in .env
npm run migrate                     # apply DB migrations
npm run dev                         # Fastify API      (terminal 1)
npm run dev:worker                  # BullMQ worker    (terminal 2)
```

The API and worker are **separate processes** — the API enqueues, the worker
executes. Running only `npm run dev` will accept requests but never process them.
Config env is `MINT_*` (legacy `VAGENT_*` still works as fallback). Local values
live in `.env` (gitignored).

**Verify any change:** `npm run typecheck` && `npm test` (needs Redis + Postgres
running — the suite is not hermetic).

---

## The one executor contract

Every node/tool/memory executor is the SAME shape. Learn this once:

```ts
export const myExecutor = async (
  input: unknown,
  ctx: ExecutorContext,
  config?: MyConfig,
): Promise<Result<MyOutput, ExecutorError>> => {
  const parsed = mySchema.safeParse(input);
  if (!parsed.success) return err(validationError(`Invalid input: ${parsed.error.message}`, { nodeId: ctx.nodeId }));
  // ...do work using ctx.* services (never singletons)...
  return ok(output);
};
```

- **Return, never throw, for expected failures.** `ok(value)` or
  `err(createExecutorError(code, msg, { nodeId, retryable }))`. A thrown
  exception is caught by the worker and treated as an unexpected error.
- Use the explicit constructors from `@/shared/executor-context`:
  `validationError` / `configError` (non-retryable), `providerError` /
  `toolError` / `timeoutError` (retryable). This is what makes
  `retryable:false` actually skip BullMQ retries.
- **Depend only on `ctx`**, not on singletons. `ctx.models.getModel(id)`,
  `ctx.memory.{getSessionMessages,addSessionMessage,getSessionSummary,updateSessionSummary}`,
  `ctx.tools.resolve(name)`, `ctx.logger`, `ctx.emitEvent`, `ctx.config`,
  `ctx.isCancelled`, `ctx.redis`. (Do NOT import `sessionStore`, `chatModels`,
  or `executorRegistry` inside a node executor.)

## How a `kind` resolves to an executor

The worker does `resolveExecutor(kind)` → `executorRegistry.nodes.<kind.split(".")>`.
So **a node's `kind` is its dotted path under the `nodes` registry tree**:

| Registry path (`src/executors/nodes/index.ts`) | Node `kind` |
|---|---|
| `nodes.system.guardPolicy` | `system.guardPolicy` |
| `nodes.system.nodeNoop` | `system.nodeNoop` (note: NOT `system.noop`) |
| `nodes.system.router` | `system.router` |
| `nodes.agents.reasoning` | `agents.reasoning` |

⚠️ **Tools and memory executors are NOT reachable as node kinds** (the resolver
hardcodes the `nodes` branch). Tools are invoked *inside* `agents.reasoning` via
its `config.tools`, resolved through `ctx.tools.resolve(name)`.

## Workflow anatomy

`src/workflows/<name>/index.ts` exports `schemaWorkflow.parse({ id, entry, nodes, edges })`
and is registered in `src/workflows/index.ts`. Validated at boot (unique node
ids, `entry` is a declared node, every edge references a declared node).

```ts
{
  id: "momo.salesbot",
  entry: "system.guardPolicy",            // a node id
  nodes: [
    { id: "system.guardPolicy", kind: "system.guardPolicy" },
    { id: "agents.reasoning", kind: "agents.reasoning", config: { chatModel: "deepseek.chat", systemPrompt, tools: [...] } },
  ],
  edges: [{ from: "system.guardPolicy", to: "agents.reasoning" }],   // {from,to}, NOT {source,target}
}
```

Node `id` must be unique; convention is `id === kind` for single-instance nodes.
`system.router` emits `{ target }` to pick exactly one outgoing edge.

---

## Working here: use the skills & agents

Prefer the project skills/agents — they carry the exact protocols and templates:

- **`/create-node`** — add a new node kind (executor + registration + kind).
- **`/create-tool`** — add a tool the reasoning node can call (apicall or custom).
- **`/create-workflow`** — compose a workflow from available nodes.
- **`/update-node`** — safely modify an existing node or make a variant.
- Agents: `node-builder`, `tool-builder`, `workflow-builder`, `mint-reviewer`
  (project-aware reviewer that knows the pitfalls below).

Reference docs: `.claude/docs/architecture.md` (how a run flows),
`.claude/docs/node-catalog.md` (every node/tool with its I/O), and
`.claude/docs/gotchas.md` (**read before touching orchestration or the
reasoning node — there are real known bugs**).

## Hard rules (violating these breaks things)

1. Edges are `{ from, to }`. Node `kind` is a dotted path under `nodes`.
2. Executors return `Result`; use the typed error constructors so `retryable`
   is honored.
3. New executor = new folder `index.ts` + `<name>.type.ts` (Zod I/O schemas) +
   one registration line. Then `npm run typecheck` && `npm test`.
4. Never `import` `sessionStore`/`chatModels`/`executorRegistry` inside a node —
   go through `ctx`.
5. BullMQ job ids cannot contain `:` (use `__`).
6. After any change, verify by driving a real run through both processes, not
   just unit tests (see `.claude/docs/gotchas.md` — unit tests hand-simulate the
   worker and have missed real bugs).
