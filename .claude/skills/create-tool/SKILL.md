---
name: create-tool
description: Create a tool the agents.reasoning node can call — an HTTP "apicall" tool (config only, no code) or a new custom tool handler in the registry. Use when the user wants the agent to call an external API or perform an action mid-reasoning.
---

# Create a tool

Tools run *inside* the `agents.reasoning` tool-calling loop. They are NOT graph
node kinds. Pick the right kind of tool.

## Option A — apicall tool (preferred; no new code)

Add an entry to a reasoning node's `config.tools[]` in the workflow file. It
reuses the shared `tools.apicall` handler.

```ts
tools: [
  {
    name: "getUser",                       // the LLM sees this name
    type: "apicall",                       // resolves to executorRegistry.tools.apicall
    description: "Fetch a user by id. Call when the user asks about an account.",
    config: {
      method: "GET",                       // GET/POST/PUT/PATCH/DELETE all send their own verb
      url: "https://api.example.com/users/${{fromAI(userId)}}",
      schema: {                            // REQUIRED so ${{fromAI(userId)}} resolves
        type: "object",
        properties: { userId: { type: "string", description: "the user id" } },
        required: ["userId"],
      },
      headers: {},
      query: {},
      body: {},
      dataKey: "",                         // optional: pluck this field from the JSON response
      withAuthentication: false,
      authenticationConfig: {},            // bearer token via env: { tokenEnv: "MY_TOKEN_ENV" }
    },
  },
]
```

Rules & known limits (see `.claude/docs/gotchas.md`):
- `${{fromAI(x)}}` resolves ONLY if `config.schema` declares field `x`. Without a
  schema the tool is a plain DynamicTool whose arg is `{ input }`, so `fromAI`
  yields `""`. URL-embedded values are URL-encoded automatically.
- `schema` supports `string`/`number`/`integer`/`boolean`, `enum`, `array` (with
  `items`), and nested `object` recursively (zodSchemaRebuilder).
- Write a strong `description` — the model decides when to call based on it.
- Test example URLs against `https://dummyjson.com/*` (used by shipped workflows).

## Option B — custom tool handler (when apicall can't do it)

A tool that runs code (compute, DB, multi-step). Same executor contract as a node.

1. `src/executors/tools/<name>/<name>.type.ts` — Zod `*InputSchema`/`*OutputSchema`.
2. `src/executors/tools/<name>/index.ts` — see `src/executors/tools/check/index.ts`
   as the template. Signature `(input, ctx, config?) => Promise<Result<Output>>`.
   The reasoning loop calls it as `handler(args, ctx, toolConfig)` and turns
   `ok(value)` into the tool message (value is stringified).
3. Register in `src/executors/tools/index.ts`:
   ```ts
   import { toolMyThing } from "./myThing";
   export const tools: any = { chatModels, "check.default": toolCheck, apicall: toolApiCall, myThing: toolMyThing };
   ```
4. Reference it in a reasoning node: `{ name: "myThing", type: "myThing", description, config }`.
   Resolution is `ctx.tools.resolve(name) ?? ctx.tools.resolve(type)`.

## Verify
```bash
npm run typecheck && npm test
```
For a real end-to-end check the tool actually fires, drive a reasoning run with a
real `DEEPSEEK_API_KEY` and a prompt that should trigger the tool; confirm in the
logs / run events.

## Done checklist
- [ ] apicall: entry added to the reasoning `config.tools`, `schema` present if
      using `${{fromAI()}}`
- [ ] custom: executor + Zod types + registration + `<name>.test.ts`
- [ ] `npm run typecheck` clean; tests green
- [ ] reported the tool name/type and which workflow(s) use it
