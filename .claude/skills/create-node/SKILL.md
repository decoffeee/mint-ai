---
name: create-node
description: Create a new node kind in mint-ai — a graph-executable executor under the `nodes` registry. Use when adding a new step type that workflows can wire in (validation, transform, an LLM/agent step, a branch, etc.). Produces the executor folder, Zod I/O types, registration, and a test.
---

# Create a node

A **node** is an executor registered under the `nodes` tree; its `kind` is the
dotted path. Follow these steps exactly.

## 1. Choose domain, name, and kind
- Domain groups nodes: `system` (plumbing), `agents` (LLM), or a new domain.
- Registry path decides the kind: registered at `nodes.<domain>.<key>` →
  kind `<domain>.<key>`. Example: key `myTransform` under `system` →
  kind `system.myTransform`.

## 2. Create the types file
`src/executors/nodes/<domain>/<name>/<name>.type.ts`:

```ts
import { z } from "zod";

export const <name>InputSchema = z.object({
  // TODO: the fields this node reads from its job input.
  // Runner passes { ...workflowInput, sessionId, prevOutput } to each node.
  message: z.string(),
});
export const <name>OutputSchema = z.object({
  // TODO: what this node returns (persisted to run_nodes.output, passed on as prevOutput).
  result: z.string(),
});

export type Prop<Name>Input = z.infer<typeof <name>InputSchema>;
export type Prop<Name>Output = z.infer<typeof <name>OutputSchema>;
```

## 3. Create the executor
`src/executors/nodes/<domain>/<name>/index.ts`:

```ts
import { ExecutorContext, validationError, createExecutorError } from "@/shared/executor-context";
import { Result, ok, err } from "@/shared/result";
import { <name>InputSchema, <name>OutputSchema, Prop<Name>Output } from "./<name>.type";

export const <name> = async (
  input: unknown,
  ctx: ExecutorContext,
  config?: Record<string, unknown>,
): Promise<Result<Prop<Name>Output, any>> => {
  try {
    const parsed = <name>InputSchema.safeParse(input);
    if (!parsed.success) {
      return err(validationError(`Invalid input: ${parsed.error.message}`, { nodeId: ctx.nodeId }));
    }

    // --- work here, using ctx.* services only ---
    // ctx.memory.getSessionMessages / addSessionMessage / getSessionSummary / updateSessionSummary
    // ctx.models.getModel(id)   ctx.tools.resolve(name)   ctx.logger   ctx.emitEvent(type, data)
    const output = { result: parsed.data.message };

    const outParsed = <name>OutputSchema.safeParse(output);
    if (!outParsed.success) {
      return err(validationError(`Invalid output: ${outParsed.error.message}`, { nodeId: ctx.nodeId }));
    }
    return ok(outParsed.data);
  } catch (error) {
    return err(createExecutorError("INTERNAL_ERROR", error instanceof Error ? error.message : "Unknown error", { nodeId: ctx.nodeId, cause: error, retryable: false }));
  }
};
```

Rules: return `err(...)`, never throw, for expected failures. Retryable transient
failures → `providerError`/`toolError`/`timeoutError`. Never import
`sessionStore`/`chatModels`/`executorRegistry` — use `ctx`.

## 4. Register it
Edit `src/executors/nodes/index.ts` — add the import and place it in the tree:

```ts
import { <name> } from "./<domain>/<name>";
export const nodes: any = {
  system: { nodeNoop, guardPolicy, router, <name> /* if domain=system */ },
  agents: { reasoning },
};
```

The nested key becomes the kind segment: `nodes.system.<name>` → kind
`system.<name>`. Double-check the key spelling equals the intended kind.

## 5. Test it (no network/DB)
`src/executors/nodes/<domain>/<name>/<name>.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { <name> } from "./index";
import { createMockExecutorContext } from "@/shared/executor-context";
import { isOk, isErr } from "@/shared/result";

describe("<name>", () => {
  it("returns ok for valid input", async () => {
    const res = await <name>({ message: "hi" }, createMockExecutorContext(), {});
    expect(isOk(res)).toBe(true);
  });
  it("returns a non-retryable err for invalid input", async () => {
    const res = await <name>({}, createMockExecutorContext(), {});
    expect(isErr(res)).toBe(true);
    if (isErr(res)) expect(res.error.retryable).toBe(false);
  });
});
```

## 6. Verify
```bash
npm run typecheck && npm test
```
Then wire the node into a workflow (`/create-workflow`) and boot to confirm it
resolves (`No executor found for kind` means the registration key ≠ the kind).

## Done checklist
- [ ] `<name>.type.ts` with `*InputSchema` / `*OutputSchema` + `Prop*` types
- [ ] `index.ts` executor following the contract, using only `ctx.*`
- [ ] registered in `src/executors/nodes/index.ts`; key == kind segment
- [ ] `<name>.test.ts` green; `npm run typecheck` clean
- [ ] reported the exact `kind` and how to use it in a workflow
