import { describe, it, expect } from "vitest";
import { executorRegistry } from "@/executors";

/** Plain `{}` object (registry grouping), not a class instance like a chat model. */
function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== "object") return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/**
 * Collect every leaf executor function in the (nested) registry, paired with
 * its dotted path for readable failure messages. Only plain-object groupings
 * are traversed, so LangChain chat-model *instances* under tools.chatModels
 * (which are not executors) are skipped rather than mistaken for executors.
 */
function collectExecutors(
  node: unknown,
  path: string[] = [],
): Array<{ path: string; fn: (...args: any[]) => unknown }> {
  if (typeof node === "function") {
    return [{ path: path.join("."), fn: node as (...args: any[]) => unknown }];
  }
  if (isPlainObject(node)) {
    return Object.entries(node).flatMap(([k, v]) =>
      collectExecutors(v, [...path, k]),
    );
  }
  return [];
}

describe("executor registry conformance", () => {
  const executors = collectExecutors(executorRegistry);

  it("registers at least the known executors", () => {
    expect(executors.length).toBeGreaterThan(0);
  });

  // Replaces the deleted arity-based "pattern detector": every executor must be
  // the single new-pattern shape `(input, ctx, config?)` — i.e. arity >= 2.
  it.each(executors)(
    "'%s' is a function taking (input, ctx, config?)",
    ({ fn }) => {
      expect(typeof fn).toBe("function");
      expect(fn.length).toBeGreaterThanOrEqual(2);
    },
  );
});
