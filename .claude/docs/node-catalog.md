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
    `deepseek.chat`, `deepseek.reasoner` (real reasoner model), `claude.sonnet`,
    `claude.opus`, `claude.haiku`, `openai.gpt4o`, `openai.gpt4o-mini`.
  - `systemPrompt` (string): persona/instructions.
  - `dependencies` (string[]): hint listing essential session-summary keys.
  - `temperature` (number): honored — a model variant is built/cached at that
    temperature (chatModels factory).
  - `maxTokensPerRun` (via env/RuntimeConfig): enforced — the run fails with
    `TOKEN_BUDGET_EXCEEDED` if exceeded; `runs.tokens_used` reflects real usage.
  - `tools` (array): apicall/custom tool declarations (see `/create-tool`).
  - `outputSchema` (JSON descriptor): supported — the model is instructed with a
    prompt derived from the schema and the result is validated recursively
    (primitives, `enum`, `array`, nested `object`). JSOC is the default.
  - `outputStrict` (boolean, default false): reject unknown keys in
    `outputSchema` output instead of stripping them (opt-in; strict can fail a
    run a lenient schema would pass).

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
- Supports GET/POST/PUT/PATCH/DELETE (each sends its own verb; an unsupported
  method returns CONFIG_ERROR).
- `${{fromAI(key)}}` URL/field templating needs `config.schema` to declare `key`;
  values in the URL are URL-encoded; schema supports primitives, enum, array, and
  nested object (zodSchemaRebuilder, recursive).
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
