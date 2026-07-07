import { z } from "zod";
import {
  ExecutorContext,
  ToolHandler,
  createExecutorError,
  validationError,
  providerError,
} from "@/shared/executor-context";
import { Result, ok, err, isOk } from "@/shared/result";
import {
  extractStructured,
  describeOutputSchema,
} from "@/shared/helpers/structuredOutput";
import {
  schemaNodeAIReasoningInput,
  schemaNodeAIReasoningOutput,
  PropNodeAIReasoningInput,
  PropNodeAIReasoningOutput,
} from "./reasoning.type";

import { parseJsoc } from "@/shared/helpers/parseJSOC";
import { JsocReplyStreamer } from "@/shared/helpers/parseJSOC/replyStream";
import { lcToText } from "@/shared/helpers/lcToText";
import { DynamicStructuredTool, DynamicTool } from "@langchain/core/tools";
import {
  HumanMessage,
  AIMessage,
  SystemMessage,
  ToolMessage,
  BaseMessage,
} from "@langchain/core/messages";
import { zodSchemaRebuilder } from "@/shared/helpers/zodSchemaRebuilder";

/** Unwrap a tool handler's Result into a string for a ToolMessage. */
function toolResultToString(res: any, toolName: string): string {
  if (res && typeof res.isOk === "function") {
    return isOk(res)
      ? String(res.value)
      : `Tool ${toolName} failed: ${res.error?.message ?? "error"}`;
  }
  return String(res);
}

/** ─────────────────────────────────────────────────────────────────────────────
 * Helpers
 * ────────────────────────────────────────────────────────────────────────────*/

// Keep for backward-compat filter of old stored messages, but we won't write new ones.
const SUMMARY_PREFIX = "SUMMARY:: ";

/** Convert {role, content} -> LangChain message */
function toBaseMessage(m: { role: string; content: string }): BaseMessage {
  switch (m.role) {
    case "assistant":
      return new AIMessage(m.content);
    case "system":
      return new SystemMessage(m.content);
    case "tool":
      return new ToolMessage({
        content: m.content,
        tool_call_id: `rehydrated-${Date.now()}`,
      });
    case "user":
    default:
      return new HumanMessage(m.content);
  }
}

/** Detect short acks and polarity */
type AckKind = "positive" | "negative" | null;
function classifyAck(s: string): AckKind {
  const t = (s || "").trim().toLowerCase();
  if (
    /^(y|ye|yes|yeah|yup|yep|sure|ok|okay|pls|please|do it|go ahead|continue|that works|sounds good|alright|go on|proceed|yes please)[.!?]*$/i.test(
      t,
    )
  )
    return "positive";
  if (/^(n|no|nope|nah|not really|don't|do not|stop|cancel)[.!?]*$/i.test(t))
    return "negative";
  return null;
}

/** Last assistant utterance (ignoring recaps/summaries) */
function lastAssistantUtterance(
  history: Array<{ role: string; content: string }>,
): string | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.role !== "assistant") continue;
    const c = m.content.trim();
    if (c.startsWith(SUMMARY_PREFIX)) continue;
    if (c.startsWith("Recap:")) continue;
    if (!c) continue;
    return c;
  }
  return null;
}

/** Fallback JSOC wrapper */
/**
 * JSOC — the default output schema for the reasoning node. One schema among
 * many: a workflow can supply its own `outputSchema` descriptor instead.
 */
const jsocSchema = z.object({
  v: z.literal("jsoc-1"),
  reply: z.string(),
  summary: z
    .record(z.string(), z.string())
    .refine((s) => typeof s.phase === "string" && typeof s.intent === "string", {
      message: "summary must include string 'phase' and 'intent'",
    }),
});

/** Resolve the output schema for this node: custom descriptor, else JSOC. */
function resolveOutputSchema(config?: {
  outputSchema?: Record<string, unknown>;
  outputStrict?: boolean;
}): { schema: z.ZodType<any>; custom: boolean } {
  if (config?.outputSchema) {
    return {
      // Lenient by default (unknown keys stripped). Opt in with
      // `outputStrict: true` to reject unknown keys (mirrors JSOC's allow-list)
      // — a behavior change a flaky model could trip, so it's the caller's call.
      schema: zodSchemaRebuilder(config.outputSchema as any, {
        strict: config?.outputStrict === true,
      }) as z.ZodType<any>,
      custom: true,
    };
  }
  return { schema: jsocSchema as z.ZodType<any>, custom: false };
}

/** ─────────────────────────────────────────────────────────────────────────────
 * Node: agents.reasoning
 * ────────────────────────────────────────────────────────────────────────────*/

/**
 * AI Reasoning Node: LLM inference with tool-calling loop
 *
 * Manages conversation with LLM, session context, and tool invocation.
 * Returns structured reply with summary metadata.
 *
 * @param input - Raw input to validate
 * @param ctx - ExecutorContext with logger, metrics, config
 * @returns Result<PropNodeAIReasoningOutput, ExecutorError>
 */
export const nodeAIReasoning = async (
  input: unknown,
  ctx: ExecutorContext,
  config?: {
    chatModel: string;
    systemPrompt?: string;
    temperature?: number;
    dependencies?: string[];
    outputSchema?: Record<string, unknown>;
    /** Reject unknown keys in `outputSchema` output (default: lenient/strip). */
    outputStrict?: boolean;
    tools?: {
      name: string;
      type: string;
      description?: string;
      config?: any;
    }[];
  },
): Promise<Result<PropNodeAIReasoningOutput, any>> => {
  try {
    // 1. Validate input schema
    const parseResult = schemaNodeAIReasoningInput.safeParse(input);
    if (!parseResult.success) {
      ctx.logger.warn(
        {
          errors: parseResult.error.issues,
          nodeId: ctx.nodeId,
        },
        "Invalid input to nodeAIReasoning",
      );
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

    const parsed = parseResult.data;
    const sessionId = parsed.sessionId;

    ctx.logger.debug(
      {
        event: "node.started",
        nodeId: ctx.nodeId,
        sessionId,
        messagePreview: parsed.message.substring(0, 50),
      },
      "Executing nodeAIReasoning",
    );

    // 2. Resolve LLM model (via the injected models service). Passing
    //    temperature builds/caches a model variant so it is actually honored.
    const model: any = ctx.models.getModel(config?.chatModel ?? "", {
      temperature: config?.temperature,
    });
    if (!model) {
      return err(
        createExecutorError(
          "CONFIG_ERROR",
          `Unknown chatModel: ${String(config?.chatModel)}`,
          {
            nodeId: ctx.nodeId,
            retryable: false,
          },
        ),
      );
    }

    // 3. Persist user message on entry (via the injected memory service)
    if (sessionId) {
      try {
        await ctx.memory.addSessionMessage(sessionId, {
          role: "user",
          content: parsed.message,
        });
      } catch (e) {
        ctx.logger.warn(
          { error: e, sessionId, nodeId: ctx.nodeId },
          "Failed to persist user message",
        );
      }
    }

    // 4. Load session context (bounded by the process-wide memory limit)
    const rawHistory = sessionId
      ? await ctx.memory.getSessionMessages(sessionId)
      : [];
    const latestSummary = sessionId
      ? await ctx.memory.getSessionSummary(sessionId)
      : null;

    // Filter out legacy summary/recap lines from history and order oldest → newest
    const filtered = rawHistory.filter(
      (m) =>
        !m.content.startsWith(SUMMARY_PREFIX) &&
        !m.content.startsWith("Recap:"),
    );
    const chronological = filtered.slice().reverse();
    const recentMessages = chronological.slice(-10);

    // Resolve the output schema once, and instruct the model with a format
    // prompt that MATCHES it: JSOC's own prompt by default, or a prompt derived
    // from a custom outputSchema (otherwise the model would emit JSOC and fail
    // the custom schema).
    const { schema: outSchema, custom } = resolveOutputSchema(config);
    const formatInstruction = custom
      ? describeOutputSchema(config!.outputSchema as any)
      : parseJsoc.prompt;

    // 5. Construct system prompt
    const sysPrompt = [
      config?.systemPrompt ?? "You are a helpful assistant named Momo.",
      "SESSION BEHAVIOR RULES:",
      "- Treat the session summary JSON as the single source of truth for context/state.",
      "- If the user reply is short (e.g., 'yes', 'ok', 'no'), interpret it relative to the last assistant message and continue that flow appropriately.",
      "- Prefer reusing known info from the summary or recent messages over repeating tool calls.",
      config?.dependencies
        ? `ESSENTIAL SUMMARY KEYS: ${JSON.stringify(config.dependencies)}`
        : "",
      formatInstruction,
    ]
      .filter(Boolean)
      .join("\n\n");

    const ackKind = classifyAck(parsed.message);
    const lastAI = lastAssistantUtterance(recentMessages);

    // 6. Build message stack for LLM
    const messages: BaseMessage[] = [
      new SystemMessage(sysPrompt),
      ...(latestSummary
        ? [
            new SystemMessage(
              `SESSION SUMMARY (authoritative JSON): ${JSON.stringify(latestSummary)}`,
            ),
          ]
        : []),
      ...recentMessages.map(toBaseMessage),
      ...(ackKind && lastAI
        ? [
            new SystemMessage(
              ackKind === "positive"
                ? `ACK INTERPRETATION: User confirmed. Continue from the last assistant message:\n"""${lastAI}"""`
                : `ACK INTERPRETATION: User declined the previous proposal. Based on the last assistant message:\n"""${lastAI}"""\nOffer the next best step or ask a targeted follow-up aligned with the session summary.`,
            ),
          ]
        : []),
    ];

    // 7. Hydrate tools for LLM. Resolve each configured tool to its handler via
    //    the injected tool service (by name, then by type e.g. "apicall").
    const handlerRegistry: Record<string, ToolHandler | undefined> = {};
    const toolConfigMap: Record<string, any> = {};
    (config?.tools ?? []).forEach((t) => {
      handlerRegistry[t.name] =
        ctx.tools.resolve(t.name) ?? ctx.tools.resolve(t.type);
      toolConfigMap[t.name] = t.config || {};
    });

    // Invoke a tool handler with the correct (input, ctx, config) signature and
    // unwrap its Result to a string.
    const runTool = async (name: string, input: unknown): Promise<string> => {
      const handler = handlerRegistry[name];
      if (!handler) return `Tool ${name} not found`;
      const res = await handler(input, ctx, toolConfigMap[name]);
      return toolResultToString(res, name);
    };

    const hydratedTools =
      config?.tools?.map((t: any) =>
        t.config?.schema
          ? new DynamicStructuredTool({
              name: t.name,
              description: t.description || "",
              schema: zodSchemaRebuilder(t.config.schema),
              func: async (input: any) => runTool(t.name, input),
            })
          : new DynamicTool({
              name: t.name,
              description: t.description || "",
              func: async (input: string) => runTool(t.name, input),
            }),
      ) ?? [];

    // A model call that surfaces provider/network failures as RETRYABLE
    // providerError, instead of the catch-all non-retryable INTERNAL_ERROR — so
    // a transient DeepSeek/OpenAI/Anthropic outage is retried by the worker.
    const callModel = async <R>(fn: () => Promise<R>): Promise<R> => {
      try {
        return await fn();
      } catch (e) {
        throw providerError(
          `LLM call failed: ${e instanceof Error ? e.message : String(e)}`,
          { nodeId: ctx.nodeId, cause: e },
        );
      }
    };
    // Record token usage from a model result to the run's durable total, and
    // keep a local running tally for budget enforcement.
    const maxTokens = ctx.config.maxTokensPerRun;
    let runTokens = maxTokens ? await ctx.metrics.getRunTokenCount(ctx.runId) : 0;
    const recordUsage = (r: any) => {
      const u = r?.usage_metadata;
      if (u && typeof u.total_tokens === "number") {
        ctx.metrics.recordTokens(ctx.runId, {
          input: u.input_tokens ?? 0,
          output: u.output_tokens ?? 0,
          total: u.total_tokens,
        });
        runTokens += u.total_tokens;
      }
    };

    // Wrapper the extractor uses for its repair invoke (same retryable mapping
    // + token metering).
    const wrappedModel = {
      invoke: async (m: any, o?: any) => {
        const r = await callModel(() => model.invoke(m, o));
        recordUsage(r);
        return r;
      },
    };

    // 8. LLM reasoning — stream tokens when no tools, invoke when tools present
    let result: any;
    const hasTools = hydratedTools.length > 0;

    if (!hasTools && ctx.emitEvent) {
      let fullContent = "";
      let streamUsage: any;
      // The model streams raw structured JSON (JSOC by default). For JSOC we
      // stream only the decoded `reply` text so the client sees clean prose, not
      // `{"v":"jsoc-1","reply":"…`. For a custom outputSchema there is no single
      // reply field to reveal, so we suppress per-token events (the caller reads
      // the validated object from the returned result).
      const replyStreamer = custom ? null : new JsocReplyStreamer();
      const stream: any = await callModel(() =>
        model.stream(messages, {
          temperature: config?.temperature ?? 0.7,
        }),
      );
      for await (const chunk of stream) {
        const token = (chunk as any)?.content ?? "";
        if (token) {
          fullContent += token;
          if (replyStreamer) {
            const clean = replyStreamer.push(token);
            if (clean) ctx.emitEvent("token", { content: clean });
          }
        }
        if ((chunk as any)?.usage_metadata) streamUsage = (chunk as any).usage_metadata;
      }
      result = { content: fullContent, usage_metadata: streamUsage };
      recordUsage(result);
    } else {
      result = await callModel(() =>
        model.invoke(messages, {
          temperature: config?.temperature ?? 0.7,
          tools: hydratedTools,
        }),
      );
      recordUsage(result);
    }

    let maxToolLoops = config?.tools?.length
      ? (ctx.config.maxToolLoops ?? 3)
      : 0;
    // LangChain normalizes tool calls onto result.tool_calls ({ name, args, id })
    // across DeepSeek / OpenAI / Anthropic — not the OpenAI-only wire format.
    while (result.tool_calls?.length && maxToolLoops-- > 0) {
      // Add the AI message with tool_calls to messages first
      messages.push(result);

      for (const call of result.tool_calls) {
        const toolName = call.name;
        const args = call.args; // already an object
        let toolResult: string;
        try {
          toolResult = await runTool(toolName, args);
          ctx.logger.debug(
            {
              toolName,
              nodeId: ctx.nodeId,
              resultPreview: toolResult.slice(0, 100),
            },
            "Tool executed successfully",
          );
        } catch (toolErr) {
          toolResult = `Tool ${toolName} failed: ${toolErr}`;
          ctx.logger.warn(
            { toolName, error: toolErr, nodeId: ctx.nodeId },
            "Tool execution failed",
          );
        }
        messages.push(
          new ToolMessage({
            content: toolResult,
            tool_call_id: call.id,
          }),
        );
      }
      result = await callModel(() =>
        model.invoke(messages, {
          temperature: config?.temperature ?? 0.7,
          tools: hydratedTools,
        }),
      );
      recordUsage(result);
    }

    // 9. Extract & validate structured output against the schema resolved above
    //    (JSOC by default; the model was already instructed with the matching
    //    format prompt). On failure, repair once by re-invoking (without tools)
    //    with the validation error in-prompt; then fail non-retryably.
    const initialContent = ((result as any)?.content ?? lcToText(result)) as string;
    const extracted = await extractStructured<any>({
      model: wrappedModel,
      messages,
      schema: outSchema,
      initialContent,
      invokeOptions: { temperature: config?.temperature ?? 0.7 },
      maxRepairs: 1,
    });

    if (!extracted.ok) {
      ctx.logger.warn(
        { nodeId: ctx.nodeId, error: extracted.error },
        "Model output did not satisfy the output schema after repair",
      );
      return err(
        validationError(
          `Model output did not satisfy the output schema after repair: ${extracted.error}`,
          { nodeId: ctx.nodeId },
        ),
      );
    }

    // Enforce the per-run token budget (bounded by the tool-loop cap upstream).
    if (maxTokens && runTokens > maxTokens) {
      return err(
        createExecutorError(
          "TOKEN_BUDGET_EXCEEDED",
          `Run exceeded token budget: ${runTokens} > ${maxTokens} tokens`,
          { nodeId: ctx.nodeId, retryable: false },
        ),
      );
    }

    const validated = extracted.value;
    const replyText: string = custom
      ? typeof validated.reply === "string"
        ? validated.reply
        : JSON.stringify(validated)
      : validated.reply;
    const jsocSummary: Record<string, string> =
      validated.summary && typeof validated.summary === "object"
        ? validated.summary
        : {};

    // 10. Persist assistant message and merge the summary (via memory service)
    if (sessionId) {
      try {
        await ctx.memory.addSessionMessage(sessionId, {
          role: "assistant",
          content: replyText,
        });
        await ctx.memory.updateSessionSummary(sessionId, jsocSummary);
      } catch (e) {
        ctx.logger.warn(
          { error: e, sessionId, nodeId: ctx.nodeId },
          "Failed to persist assistant message or summary",
        );
      }
    }

    // 11. Validate output schema
    const output = {
      reply: replyText,
      summary: jsocSummary ?? {
        phase: "none",
        intent: "none",
        reason: "no_summary",
      },
    };
    const validateResult = schemaNodeAIReasoningOutput.safeParse(output);
    if (!validateResult.success) {
      ctx.logger.error(
        {
          errors: validateResult.error.issues,
          nodeId: ctx.nodeId,
        },
        "Invalid output from nodeAIReasoning",
      );
      return err(
        createExecutorError(
          "INVALID_OUTPUT",
          `Invalid output: ${validateResult.error.message}`,
          {
            nodeId: ctx.nodeId,
            retryable: false,
          },
        ),
      );
    }

    ctx.logger.debug(
      {
        event: "node.finished",
        nodeId: ctx.nodeId,
        sessionId,
        replyPreview: replyText.substring(0, 50),
      },
      "nodeAIReasoning execution complete",
    );

    return ok(validateResult.data);
  } catch (error) {
    // Preserve an already-structured ExecutorError (e.g. providerError thrown by
    // callModel is retryable) — only wrap genuinely unexpected throws as
    // non-retryable INTERNAL_ERROR.
    const isExecutorError =
      error && typeof error === "object" && "code" in error && "retryable" in error;
    const executorError = isExecutorError
      ? (error as ReturnType<typeof createExecutorError>)
      : createExecutorError(
          "INTERNAL_ERROR",
          error instanceof Error ? error.message : "Unknown error",
          { nodeId: ctx.nodeId, cause: error, retryable: false },
        );

    ctx.logger.error(
      { error: executorError, nodeId: ctx.nodeId },
      "Error in nodeAIReasoning",
    );

    return err(executorError);
  }
};
