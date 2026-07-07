---
name: create-workflow
description: Compose a new mint-ai workflow (or edit one) as a graph of existing nodes. Use when the user describes an outcome and wants a runnable workflow. Reuses available nodes/tools; only creates new ones when a capability is genuinely missing.
---

# Create a workflow

A workflow is a validated graph registered at boot. Build the smallest correct
graph from existing nodes; delegate to `/create-node` or `/create-tool` only for
a truly missing capability.

## 1. Design the graph
Map the outcome to nodes (see `.claude/docs/node-catalog.md`):
- Input policy check → `system.guardPolicy` (input `{ message }`, output `{ allow, reason }`).
- LLM turn with optional tools + structured output → `agents.reasoning`.
- Branch on state → `system.router` (emits `{ target }`; one edge per branch).
- Pass-through → `system.nodeNoop` (input `{ payload }`).

Linear, router-branched, and **fan-out** graphs all work (the pending-counter
join now reserves successors before dispatch). Note there is no join/barrier
node — each fan-out branch runs independently to a leaf, and the run completes
once all branches finish.

## 2. Write the workflow file
`src/workflows/<name>/index.ts` (put a long system prompt in a sibling `prompt.ts`):

```ts
import { schemaWorkflow } from "@/workflows/workflowRegistry.type";
import { systemPrompt } from "./prompt"; // optional

export const workflow<Name> = schemaWorkflow.parse({
  id: "<namespace>.<name>",              // stable id used in POST /v1/runs and getWorkflow
  entry: "system.guardPolicy",           // must be one of the node ids below
  nodes: [
    { id: "system.guardPolicy", kind: "system.guardPolicy" },
    {
      id: "agents.reasoning",
      kind: "agents.reasoning",
      config: {
        chatModel: "deepseek.chat",      // deepseek.chat | claude.sonnet | openai.gpt4o | ...
        systemPrompt,                    // the persona/instructions
        dependencies: [],                // hint: essential session-summary keys
        tools: [ /* apicall tools — see /create-tool */ ],
        // outputSchema: {...}           // AVOID for now (custom schema is unreliable — JSOC default)
      },
    },
  ],
  edges: [{ from: "system.guardPolicy", to: "agents.reasoning" }], // {from,to} — NOT {source,target}
});
```

Rules: node `id`s unique (convention `id === kind`); `entry` is a node id; every
edge endpoint is a declared node id. Kinds are dotted registry paths
(`system.nodeNoop`, not `system.noop`).

Router example (branching):
```ts
{ id: "system.router", kind: "system.router", config: {
    conditions: [{ when: { intent: "buy" }, target: "agents.checkout" }],
    fallback: "agents.browse" } }
// edges: one per branch, e.g. { from: "system.router", to: "agents.checkout" }, { from: "system.router", to: "agents.browse" }
```
The router matches `when` against the session summary + the previous node's
structured output fields.

## 3. Register it
Edit `src/workflows/index.ts`:
```ts
import { workflow<Name> } from "./<name>";
registerWorkflow(workflow<Name>);
```
Registration validates the graph at boot (unique ids, entry exists, edges valid)
and throws a clear error if malformed.

## 4. Verify by running it
```bash
npm run typecheck
npm run migrate            # if not already applied
npm run dev                # terminal 1 (API)
npm run dev:worker         # terminal 2 (worker)
curl -s -X POST localhost:3000/v1/runs \
  -H 'content-type: application/json' \
  -d '{"workflowId":"<namespace>.<name>","sessionId":"s1","input":{"message":"hello"}}'
# then poll status:
curl -s localhost:3000/v1/runs/<runId>
```
A run reaching `completed` with `output.reply` confirms the graph. (Without a
real model key, the reasoning node fails at the LLM call — that still proves the
graph + guard wired up.)

## Done checklist
- [ ] `src/workflows/<name>/index.ts` (+ `prompt.ts`) with a minimal correct graph
- [ ] registered in `src/workflows/index.ts`; boots without a validation error
- [ ] `npm run typecheck` clean
- [ ] drove a real run through API+worker; reported the workflow id + result
