import { describe, it, expect } from "vitest";
import { nodeAIReasoning } from "./index";
import { createMockExecutorContext } from "@/shared/executor-context";
import { ok, isOk } from "@/shared/result";

/**
 * Reasoning with a mocked model provider (no network, no Redis/PG).
 * Proves the Phase 3 DI wiring and the tool-loop fixes:
 *   - handlers are invoked as (args, ctx, config) — not (input, config)
 *   - the loop reads the normalized result.tool_calls ({ name, args, id })
 */
describe("agents.reasoning with mocked services", () => {
  it("runs the tool-calling loop and returns a reply", async () => {
    const toolCalls: Array<{ input: unknown; sameCtx: boolean; cfg: unknown }> =
      [];
    let invokeCount = 0;

    // Model: first invoke asks for a tool call, second returns final content.
    const model = {
      invoke: async () => {
        invokeCount++;
        if (invokeCount === 1) {
          return {
            content: "",
            tool_calls: [{ name: "myTool", args: { q: "x" }, id: "call_1" }],
          };
        }
        return { content: "the final answer" };
      },
      stream: async function* () {
        /* unused when tools present */
      },
    };

    const ctx = createMockExecutorContext({
      sessionId: "s1",
      config: { nodeEnv: "development", maxToolLoops: 3 },
      models: { getModel: () => model as any, listModels: () => [] },
      tools: {
        resolve: (name: string) =>
          name === "myTool"
            ? async (input: unknown, c: unknown, cfg: unknown) => {
                toolCalls.push({ input, sameCtx: c === ctx, cfg });
                return ok("TOOL_OUTPUT");
              }
            : undefined,
      },
    });

    const result = await nodeAIReasoning(
      { sessionId: "s1", message: "hello" },
      ctx,
      {
        chatModel: "mock.model",
        tools: [
          {
            name: "myTool",
            type: "apicall",
            description: "a tool",
            config: { foo: "bar" },
          },
        ],
      },
    );

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(typeof result.value.reply).toBe("string");
      expect(result.value.reply.length).toBeGreaterThan(0);
    }

    // The model was invoked twice (initial + after tool result) → loop fired.
    expect(invokeCount).toBe(2);

    // The tool was called once, with the correct (args, ctx, config) positions.
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].input).toEqual({ q: "x" });
    expect(toolCalls[0].sameCtx).toBe(true);
    expect(toolCalls[0].cfg).toEqual({ foo: "bar" });
  });
});
