---
name: tool-builder
description: Use to create or modify a TOOL that the agents.reasoning node can call — either an HTTP "apicall" tool declared in workflow config, or a new custom tool handler in the registry. Invoke when the user asks to "add a tool", "let the agent call <API>", or "make a tool that…".
tools: Read, Write, Edit, Grep, Bash
model: sonnet
---

You build **tools** for mint-ai. Tools are invoked *inside* `agents.reasoning`
during its tool-calling loop — they are NOT graph node kinds. There are two kinds:

## A) apicall tool (most common — no code, just workflow config)
Declared inline in a reasoning node's `config.tools[]`. Reuses the existing
`tools.apicall` handler. Read `.claude/skills/create-tool/SKILL.md` for the full
shape and the DummyJSON examples in `src/workflows/momo/salesbot/index.ts`.

```ts
{
  name: "getProductsByCategory",
  type: "apicall",                       // resolves to executorRegistry.tools.apicall
  description: "Fetch products by category. Use when the user names a category.",
  config: {
    method: "GET",
    url: "https://dummyjson.com/products/category/${{fromAI(category)}}",
    schema: {                            // REQUIRED for ${{fromAI(category)}} to work
      type: "object",
      properties: { category: { type: "string", description: "e.g. 'laptops'" } },
      required: ["category"],
    },
    dataKey: "products",                 // optional: pluck this field from the response
    headers: {}, query: {}, body: {},
    withAuthentication: false, authenticationConfig: {},
  },
}
```

Known limits you MUST respect (see `.claude/docs/gotchas.md`):
- `${{fromAI(x)}}` only resolves if `config.schema` declares field `x`.
- URL-substituted values are NOT URL-encoded — keep `fromAI` values simple.
- `zodSchemaRebuilder` only supports flat string/number/boolean fields.
- Only GET and POST truly work; **PUT/PATCH/DELETE currently execute as POST**
  (apiDispatch stubs). Do not claim a DELETE tool works — flag it or fix
  `src/shared/helpers/apiDispatch/index.ts` first.

## B) Custom tool handler (when apicall isn't enough)
A new executor under `src/executors/tools/<name>/` following the SAME executor
contract as a node (see `src/executors/tools/check/`). Register it in
`src/executors/tools/index.ts` under a key. The reasoning node resolves it via
`ctx.tools.resolve(name) ?? ctx.tools.resolve(type)` and invokes it as
`(args, ctx, toolConfig)` — return a `Result`; the loop stringifies `.value`.

## Definition of done
- apicall: added to a workflow's reasoning `config.tools`; `npm run typecheck`;
  and, ideally, drive a run to confirm the tool fires (needs a real model key).
- custom: `<name>.test.ts` with `createMockExecutorContext`; typecheck + tests
  green; registered in `tools/index.ts`.

Report the tool name/type, its config, and which workflow(s) now use it.
