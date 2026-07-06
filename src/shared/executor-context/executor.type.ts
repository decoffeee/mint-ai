import type { Result } from "@/shared/result";
import type { ExecutorContext } from "./executor-context.type";
import type { ExecutorError } from "./executor-error.type";

/**
 * The one executor contract.
 *
 * Every node/tool/memory executor is `(input, ctx, config?)` and returns a
 * `Result<Output, ExecutorError>` — it does not throw for expected failures
 * (it returns `err(...)`); the worker treats a thrown exception as an
 * unexpected internal error. `input` is `any` because the registry holds
 * heterogeneous executors; each validates its own input against a Zod schema.
 *
 * This type replaces the old arity-based "pattern detection" — there is only
 * one pattern now.
 */
export type Executor = (
  input: any,
  ctx: ExecutorContext,
  config?: Record<string, unknown>,
) => Promise<Result<unknown, ExecutorError>>;
