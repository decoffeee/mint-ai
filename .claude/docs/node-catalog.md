# Node & tool catalog

Everything you can compose today. **Node kinds** are graph-executable (usable in a
workflow's `nodes[].kind`). **Tools** are called inside `agents.reasoning`, not as
node kinds. **Memory executors** exist but are NOT reachable as node kinds.

## Node kinds (usable in workflows)

### `system.guardPolicy`
Input policy check. Registered `nodes.system.guardPolicy`.
- Input: `{ message: string }`
- Output: `{ allow: boolean, reason?: string }`
- Config: none read (hardcoded: deny if `message.length > 200`).
- ⚠️ The runner does NOT stop the workflow on `allow:false` — the guard is
  advisory only (see gotchas). Docs that claim configurable `maxLength`/
  `denyPatterns` are aspirational.

### `agents.reasoning`  — the flagship
LLM turn with tool-calling, session memory, and schema-validated output.
Registered `nodes.agents.reasoning`.
- Input: `{ sessionId: string, message: string }`
- Output: `{ reply: string, summary?: Record<string,string> }`
- Config:
  - `chatModel` (string, required): a key in the chatModels registry —
    `deepseek.chat`, `deepseek.reasoner` (aliases deepseek.chat), `claude.sonnet`,
    `claude.opus`, `claude.haiku`, `openai.gpt4o`, `openai.gpt4o-mini`.
  - `systemPrompt` (string): persona/instructions.
  - `dependencies` (string[]): hint listing essential session-summary keys.
  - `temperature` (number): ⚠️ **no-op** (models use their constructor value).
  - `tools` (array): apicall/custom tool declarations (see `/create-tool`).
  - `outputSchema` (JSON descriptor): ⚠️ **currently unreliable** — the JSOC
    prompt is always injected, so the model emits JSOC and a custom schema
    typically fails validation. Prefer the default JSOC `{reply, summary}`.

### `system.router`
Branch selector. Registered `nodes.system.router`.
- Input: `{ sessionId: string, message?: string, prevOutput?: unknown }`
- Output: `{ target: string, matched: boolean }` — the runner follows only the
  edge whose `to === target`.
- Config: `{ conditions: [{ when: Record<string,string>, target: string }], fallback: string }`
  (required). Matches `when` against the session summary AND the previous node's
  structured output (nested `summary` + top-level scalar fields); prevOutput wins
  on key collision; first match wins, else `fallback`.

### `system.nodeNoop`
Pass-through/placeholder. Registered `nodes.system.nodeNoop`.
- Input: `{ payload: unknown }`  Output: `{ echoed: unknown }`
- ⚠️ Kind is `system.nodeNoop` (the registry key is `nodeNoop`), NOT `system.noop`.

## Tools (called inside `agents.reasoning`, via `config.tools`)
Resolved by `ctx.tools.resolve(name) ?? ctx.tools.resolve(type)`.

### `apicall`  (the generic HTTP tool — `tools.apicall`)
Declared per-tool in reasoning config; see `/create-tool` for the full shape.
- Supports GET/POST fully. ⚠️ PUT/PATCH/DELETE currently execute as POST.
- `${{fromAI(key)}}` URL/field templating needs `config.schema` to declare `key`;
  values are NOT URL-encoded; schema supports flat string/number/boolean only.
- `dataKey` optionally plucks a field from the JSON response.

### `check.default`  (`tools.check`)
Trivial echo-with-timestamp tool; useful as a template for a custom tool.

## Memory executors (NOT node kinds — reference only)
`memory.session.fetch` / `memory.session.update` exist under
`executorRegistry.memory` but are unreachable via `resolveExecutor` (which only
walks `nodes`). Session memory is used *through* `ctx.memory` inside nodes, not as
graph nodes. Do not put `memory.session.*` in a workflow's `nodes[].kind` — it
will fail with "No executor found".

## Shipped workflows (examples to copy)
- `momo.salesbot` — guard → reasoning with 3 DummyJSON apicall tools.
- `business.onboarding` — guard → reasoning with a POST apicall (bearer auth).
- `joker.chatbot` — guard → reasoning with 5 tools.
- `deepseek.reasoning` — guard → reasoning, deepseek.chat.
All four are `guard → reasoning` (linear). Files: `src/workflows/*/index.ts`.
