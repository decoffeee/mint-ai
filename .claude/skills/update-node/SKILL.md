---
name: update-node
description: Safely modify an existing node executor, or create a variant of one, in mint-ai. Use when changing a node's behavior/config, or when the user wants "a version of <node> that also does X". Preserves the executor contract and keeps existing workflows working.
---

# Update a node (or make a variant)

## First: decide MODIFY vs VARIANT
- **Modify in place** when the change should apply everywhere the node is used
  (bug fix, added capability that's backward-compatible). Check every workflow
  in `src/workflows/*` that uses the kind before changing behavior.
- **New variant** when only some workflows want the new behavior, OR the change
  would break existing callers. A variant is a NEW node (`/create-node`) that
  reuses the original's schemas/helpers.

## To MODIFY in place
1. Read the executor and its `<name>.type.ts`. Identify input/output schemas and
   which `ctx.*` services it uses.
2. Keep the contract: still `(input, ctx, config?) => Promise<Result<Output>>`;
   still validate input and output; still return `err(...)` (never throw) for
   expected failures; still use only `ctx.*`.
3. If you change the INPUT or OUTPUT schema, this is a breaking change:
   - New required input field → every predecessor must now provide it (the runner
     passes `{ ...workflowInput, sessionId, prevOutput }`). Prefer optional +
     default.
   - Changed output shape → downstream nodes reading `prevOutput` and the
     router's field matching may break. Search for consumers.
4. Update/extend the colocated `<name>.test.ts` to cover the new behavior AND a
   regression for the old behavior.

## To make a VARIANT (reuse, don't duplicate)
1. `/create-node` for `src/executors/nodes/<domain>/<newName>/`.
2. **Import and reuse** the original's schemas/helpers rather than copy-paste:
   ```ts
   import { <orig>InputSchema } from "@/executors/nodes/<domain>/<orig>/<orig>.type";
   ```
   Extend a schema with `.extend({...})` instead of rewriting it.
3. Register the variant with its own kind; existing workflows keep using the
   original untouched. Point the workflows that want the new behavior at the new
   kind.

## Reasoning-node changes — extra care
`agents.reasoning` is the most complex node (LLM + tool loop + memory + structured
output). Before changing it, read `.claude/docs/gotchas.md`. Do NOT:
- reintroduce direct `sessionStore`/`chatModels`/`executorRegistry` imports
  (use `ctx.memory`/`ctx.models`/`ctx.tools`);
- assume `config.temperature` works (it's a no-op — set it on the model
  constructor in `src/executors/tools/chatModels/*`);
- rely on a custom `outputSchema` without also fixing the always-appended JSOC
  prompt.

## Verify
```bash
npm run typecheck && npm test
```
For behavior changes, drive a real run through the worker (not just unit tests —
they hand-simulate the worker and have missed real bugs). Confirm the workflows
that use this node still complete.

## Done checklist
- [ ] contract preserved (Result, Zod I/O, ctx-only, no throw)
- [ ] schema changes checked against all consuming workflows/nodes
- [ ] variant reuses original schemas/helpers (no copy-paste); own kind
- [ ] tests cover new + regression; typecheck clean; real run verified
