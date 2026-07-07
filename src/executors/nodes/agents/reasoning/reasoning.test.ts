import { describe, it, expect } from "vitest";
import { nodeAIReasoning } from "./index";
import { createMockExecutorContext } from "@/shared/executor-context";
import { ok, isOk, isErr } from "@/shared/result";

/** Mock context whose model streams `streamContent`, then invoke() returns
 *  successive `invokeContents` (for the repair path). No tools. */
function ctxWithModel(streamContent: string, invokeContents: string[], config: any = {}) {
  let i = 0;
  const model = {
    stream: async function* () {
      yield { content: streamContent };
    },
    invoke: async () => ({
      content: invokeContents[Math.min(i++, invokeContents.length - 1)],
    }),
  };
  const ctx = createMockExecutorContext({
    sessionId: "s1",
    config: { nodeEnv: "development", maxToolLoops: 3 },
    models: { getModel: () => model as any, listModels: () => [] },
  });
  return { ctx, config };
}

const VALID_JSOC =
  '{"v":"jsoc-1","reply":"fixed","summary":{"phase":"p","intent":"i"}}';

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
        // Final turn returns valid JSOC (the default output schema).
        return {
          content:
            '{"v":"jsoc-1","reply":"the final answer","summary":{"phase":"done","intent":"answer"}}',
        };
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

describe("agents.reasoning structured output (Phase 4)", () => {
  it("repairs invalid output once and succeeds", async () => {
    // stream yields non-JSON → one repair invoke returns valid JSOC.
    const { ctx, config } = ctxWithModel("not json at all", [VALID_JSOC]);
    const result = await nodeAIReasoning(
      { sessionId: "s1", message: "hi" },
      ctx,
      { chatModel: "mock", ...config },
    );
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value.reply).toBe("fixed");
  });

  it("fails non-retryably when output never validates", async () => {
    const { ctx, config } = ctxWithModel("nope", ["still nope"]);
    const result = await nodeAIReasoning(
      { sessionId: "s1", message: "hi" },
      ctx,
      { chatModel: "mock", ...config },
    );
    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error.code).toBe("INVALID_INPUT");
      expect(result.error.retryable).toBe(false);
    }
  });

  it("validates against a custom outputSchema (JSOC is not required)", async () => {
    const content = '{"reply":"see laptops","category":"laptops"}';
    const { ctx } = ctxWithModel(content, [content]);
    const result = await nodeAIReasoning(
      { sessionId: "s1", message: "hi" },
      ctx,
      {
        chatModel: "mock",
        outputSchema: {
          type: "object",
          properties: {
            reply: { type: "string" },
            category: { type: "string" },
          },
          required: ["reply"],
        },
      },
    );
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value.reply).toBe("see laptops");
  });

  it("instructs the model with the CUSTOM schema prompt, not JSOC (T1.1)", async () => {
    const captured: string[] = [];
    const content = '{"reply":"ok","category":"laptops"}';
    const model = {
      stream: async function* (messages: any[]) {
        captured.push(...messages.map((m) => String(m.content)));
        yield { content };
      },
      invoke: async () => ({ content }),
    };
    const ctx = createMockExecutorContext({
      sessionId: "s1",
      config: { nodeEnv: "development", maxToolLoops: 3 },
      models: { getModel: () => model as any, listModels: () => [] },
    });
    const res = await nodeAIReasoning({ sessionId: "s1", message: "hi" }, ctx, {
      chatModel: "mock",
      outputSchema: {
        type: "object",
        properties: { reply: { type: "string" }, category: { type: "string" } },
        required: ["reply"],
      },
    });
    expect(isOk(res)).toBe(true);
    const systemText = captured.join("\n");
    expect(systemText).toContain("OUTPUT CONTRACT");
    expect(systemText).toContain("category");
    expect(systemText).not.toContain("jsoc-1"); // JSOC prompt is NOT injected
  });

  it("returns a RETRYABLE providerError when the model call fails (T1.5)", async () => {
    const model = {
      stream: async () => {
        throw new Error("503 upstream overloaded");
      },
      invoke: async () => {
        throw new Error("503 upstream overloaded");
      },
    };
    const ctx = createMockExecutorContext({
      sessionId: "s1",
      config: { nodeEnv: "development", maxToolLoops: 3 },
      models: { getModel: () => model as any, listModels: () => [] },
    });
    const res = await nodeAIReasoning({ sessionId: "s1", message: "hi" }, ctx, {
      chatModel: "mock",
    });
    expect(isErr(res)).toBe(true);
    if (isErr(res)) {
      expect(res.error.code).toBe("LLM_ERROR");
      expect(res.error.retryable).toBe(true); // transient → worker will retry
    }
  });
});
