import {
  ExecutorContext,
  createExecutorError,
} from "@/shared/executor-context";
import { Result, ok, err } from "@/shared/result";
import {
  schemaNodeRouterInput,
  PropNodeRouterInput,
  PropNodeRouterOutput,
  NodeRouterConfig,
} from "./nodeRouter.type";

/** Flatten a node's structured output into routable fields: its nested
 *  `summary` plus its top-level scalar fields. */
function structuredFields(prev: unknown): Record<string, unknown> {
  if (!prev || typeof prev !== "object") return {};
  const obj = prev as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (obj.summary && typeof obj.summary === "object") {
    Object.assign(out, obj.summary as Record<string, unknown>);
  }
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || ["string", "number", "boolean"].includes(typeof v)) {
      out[k] = v;
    }
  }
  return out;
}

/**
 * System Router Node: evaluates session summary against conditions and returns target node.
 *
 * Conditions are evaluated in order; first match wins.
 * If no condition matches, `config.fallback` is used.
 *
 * Workflow usage:
 *   edges: [
 *     { from: "system.router", to: "agents.checkout" },
 *     { from: "system.router", to: "agents.browse" },
 *   ]
 *
 * The runner checks `output.target` and only enqueues the matching edge.
 */
export const nodeRouter = async (
  input: unknown,
  ctx: ExecutorContext,
  config?: NodeRouterConfig,
): Promise<Result<PropNodeRouterOutput, any>> => {
  const parseResult = schemaNodeRouterInput.safeParse(input);
  if (!parseResult.success) {
    return err(
      createExecutorError(
        "INVALID_INPUT",
        `Invalid input: ${parseResult.error.message}`,
        {
          nodeId: ctx.nodeId,
          retryable: false,
        },
      ),
    );
  }

  if (!config?.conditions?.length || !config.fallback) {
    return err(
      createExecutorError(
        "CONFIG_ERROR",
        "Router node requires conditions and fallback in config",
        {
          nodeId: ctx.nodeId,
          retryable: false,
        },
      ),
    );
  }

  const { sessionId, prevOutput } = parseResult.data;
  const summary = sessionId ? await ctx.memory.getSessionSummary(sessionId) : null;

  // Fields available for routing: the session summary PLUS the previous node's
  // structured output (its nested `summary` and its top-level scalar fields).
  // prevOutput wins on key collision (it is the more recent signal).
  const fields: Record<string, unknown> = {
    ...(summary ?? {}),
    ...structuredFields(prevOutput),
  };

  ctx.logger.debug(
    { event: "router.evaluating", nodeId: ctx.nodeId, sessionId, fields },
    "Evaluating router conditions",
  );

  for (const condition of config.conditions) {
    const allMatch = Object.entries(condition.when).every(
      ([key, value]) => key in fields && String(fields[key]) === value,
    );
    if (allMatch) {
      ctx.logger.info(
        {
          event: "router.matched",
          nodeId: ctx.nodeId,
          target: condition.target,
          when: condition.when,
        },
        "Router condition matched",
      );
      return ok({ target: condition.target, matched: true });
    }
  }

  ctx.logger.info(
    { event: "router.fallback", nodeId: ctx.nodeId, fallback: config.fallback },
    "No router condition matched, using fallback",
  );

  return ok({ target: config.fallback, matched: false });
};
