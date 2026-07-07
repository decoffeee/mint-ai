import { describe, it, expect } from "vitest";
import { nodeRouter } from "./index";
import type { NodeRouterConfig } from "./nodeRouter.type";
import { createMockExecutorContext } from "@/shared/executor-context";
import { isOk } from "@/shared/result";

function ctxWithSummary(summary: Record<string, string> | null) {
  return createMockExecutorContext({
    sessionId: "s1",
    memory: {
      getSessionMessages: async () => [],
      addSessionMessage: async () => {},
      getSessionSummary: async () => summary,
      updateSessionSummary: async () => {},
      clearSession: async () => {},
    } as any,
  });
}

const config: NodeRouterConfig = {
  conditions: [
    { when: { intent: "buy" }, target: "agents.checkout" },
    { when: { category: "laptops" }, target: "agents.laptops" },
  ],
  fallback: "agents.browse",
};

describe("nodeRouter", () => {
  it("branches on a session-summary field", async () => {
    const ctx = ctxWithSummary({ intent: "buy" });
    const res = await nodeRouter({ sessionId: "s1" }, ctx, config);
    expect(isOk(res)).toBe(true);
    if (isOk(res)) expect(res.value).toEqual({ target: "agents.checkout", matched: true });
  });

  it("branches on a PREVIOUS NODE's structured output field", async () => {
    const ctx = ctxWithSummary(null);
    // prevOutput is a reasoning result: { reply, summary: { category } }
    const res = await nodeRouter(
      { sessionId: "s1", prevOutput: { reply: "here", summary: { category: "laptops" } } },
      ctx,
      config,
    );
    expect(isOk(res)).toBe(true);
    if (isOk(res)) expect(res.value.target).toBe("agents.laptops");
  });

  it("prevOutput overrides the session summary on key collision", async () => {
    const ctx = ctxWithSummary({ intent: "browse" });
    const res = await nodeRouter(
      { sessionId: "s1", prevOutput: { summary: { intent: "buy" } } },
      ctx,
      config,
    );
    expect(isOk(res)).toBe(true);
    if (isOk(res)) expect(res.value.target).toBe("agents.checkout");
  });

  it("falls back when nothing matches", async () => {
    const ctx = ctxWithSummary({ intent: "chat" });
    const res = await nodeRouter({ sessionId: "s1" }, ctx, config);
    expect(isOk(res)).toBe(true);
    if (isOk(res)) expect(res.value).toEqual({ target: "agents.browse", matched: false });
  });
});
