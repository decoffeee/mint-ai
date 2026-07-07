import { describe, it, expect } from "vitest";
import { z } from "zod";
import { AIMessage } from "@langchain/core/messages";
import {
  extractJsonBlock,
  validateStructured,
  extractStructured,
  describeOutputSchema,
} from "./index";

describe("describeOutputSchema", () => {
  it("lists fields, marks required, and forbids prose", () => {
    const s = describeOutputSchema({
      properties: {
        reply: { type: "string", description: "the answer" },
        category: { type: "string" },
      },
      required: ["reply"],
    });
    expect(s).toContain('"reply": string (required) — the answer');
    expect(s).toContain('"category": string');
    expect(s).toMatch(/NOTHING else/i);
    expect(s).not.toContain("jsoc-1");
  });
});

const schema = z.object({ reply: z.string(), n: z.number() });

describe("extractJsonBlock", () => {
  it("strips code fences and surrounding prose", () => {
    expect(extractJsonBlock('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(extractJsonBlock('Sure: {"a":1} done')).toBe('{"a":1}');
  });
});

describe("validateStructured", () => {
  it("accepts valid JSON matching the schema", () => {
    const r = validateStructured(schema, '{"reply":"hi","n":2}');
    expect(r).toEqual({ ok: true, value: { reply: "hi", n: 2 } });
  });
  it("reports non-JSON", () => {
    const r = validateStructured(schema, "not json");
    expect(r.ok).toBe(false);
  });
  it("reports schema violations with paths", () => {
    const r = validateStructured(schema, '{"reply":"hi"}');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/n:/);
  });
});

function modelReturning(...contents: string[]) {
  let i = 0;
  return {
    invoke: async () => new AIMessage(contents[Math.min(i++, contents.length - 1)]),
  };
}

describe("extractStructured", () => {
  it("validates initial content without invoking the model", async () => {
    let invoked = 0;
    const model = {
      invoke: async () => {
        invoked++;
        return new AIMessage("");
      },
    };
    const r = await extractStructured({
      model,
      messages: [],
      schema,
      initialContent: '{"reply":"ok","n":1}',
    });
    expect(r).toMatchObject({ ok: true, repairs: 0 });
    expect(invoked).toBe(0);
  });

  it("repairs once when the initial output is invalid", async () => {
    // initialContent invalid → single repair invoke returns valid.
    const model = modelReturning('{"reply":"x","n":5}');
    const r = await extractStructured({
      model,
      messages: [],
      schema,
      initialContent: "garbage",
      maxRepairs: 1,
    });
    expect(r).toMatchObject({ ok: true, repairs: 1 });
    if (r.ok) expect(r.value).toEqual({ reply: "x", n: 5 });
  });

  it("fails after exhausting repairs", async () => {
    const model = modelReturning("still bad", "still bad");
    const r = await extractStructured({
      model,
      messages: [],
      schema,
      initialContent: "bad",
      maxRepairs: 1,
    });
    expect(r.ok).toBe(false);
    expect(r.repairs).toBe(1);
  });
});
