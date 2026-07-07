import { z } from "zod";
import { SystemMessage, type BaseMessage } from "@langchain/core/messages";
import { lcToText } from "@/shared/helpers/lcToText";

/**
 * Schema-driven structured output — the general mechanism that replaces the
 * bespoke JSOC parser. Any node can declare a zod `outputSchema`; the runtime
 * instructs the model, parses the JSON, validates it, attempts one repair pass
 * (re-invoking with the validation error in-prompt) on failure, and finally
 * reports failure so the caller can raise a non-retryable validationError.
 */

/** Strip code fences and isolate the first {...} block (tolerant of chatter). */
export function extractJsonBlock(raw: string): string {
  const t = (raw ?? "").trim();
  const noFences = t.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  const first = noFences.indexOf("{");
  const last = noFences.lastIndexOf("}");
  return first !== -1 && last !== -1 && last > first
    ? noFences.slice(first, last + 1)
    : noFences;
}

type ValidateResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

/** Pure: parse `content` as JSON and validate against `schema`. No I/O. */
export function validateStructured<T>(
  schema: z.ZodType<T>,
  content: string,
): ValidateResult<T> {
  let obj: unknown;
  try {
    obj = JSON.parse(extractJsonBlock(content));
  } catch {
    return { ok: false, error: "output was not valid JSON" };
  }
  const parsed = schema.safeParse(obj);
  if (parsed.success) return { ok: true, value: parsed.data };
  const error = parsed.error.issues
    .map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`)
    .join("; ");
  return { ok: false, error };
}

type ModelLike = {
  invoke: (messages: BaseMessage[], options?: unknown) => Promise<unknown>;
};

export type ExtractResult<T> =
  | { ok: true; value: T; repairs: number }
  | { ok: false; error: string; repairs: number };

/**
 * Validate model output against `schema`, repairing up to `maxRepairs` times.
 *
 * If `initialContent` is supplied it is validated first (attempt 0, no invoke) —
 * this lets a caller that already produced content (e.g. after a tool-calling
 * loop) reuse it and only invoke for repairs. Each repair appends the validation
 * error and re-invokes with the same options.
 */
export async function extractStructured<T>(opts: {
  model: ModelLike;
  messages: BaseMessage[];
  schema: z.ZodType<T>;
  initialContent?: string;
  invokeOptions?: unknown;
  maxRepairs?: number;
  onResult?: (result: unknown) => void;
}): Promise<ExtractResult<T>> {
  const maxRepairs = opts.maxRepairs ?? 1;
  const messages = [...opts.messages];
  let lastError = "";

  for (let attempt = 0; attempt <= maxRepairs; attempt++) {
    let content: string;
    if (attempt === 0 && opts.initialContent !== undefined) {
      content = opts.initialContent;
    } else {
      const result = await opts.model.invoke(messages, opts.invokeOptions);
      opts.onResult?.(result);
      content = ((result as any)?.content ?? lcToText(result)) as string;
    }

    const validated = validateStructured(opts.schema, content);
    if (validated.ok) return { ok: true, value: validated.value, repairs: attempt };
    lastError = validated.error;

    if (attempt < maxRepairs) {
      messages.push(
        new SystemMessage(
          `Your previous response was invalid: ${validated.error}. ` +
            `Return ONLY a single corrected JSON object that satisfies the contract — no prose, no code fences.`,
        ),
      );
    }
  }

  return { ok: false, error: lastError, repairs: maxRepairs };
}
