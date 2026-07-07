import { describe, it, expect } from "vitest";
import { zodSchemaRebuilder } from "./index";

describe("zodSchemaRebuilder", () => {
  it("builds flat primitive object schemas (backward compatible)", () => {
    const s = zodSchemaRebuilder({
      type: "object",
      properties: { name: { type: "string" }, age: { type: "number" }, ok: { type: "boolean" } },
      required: ["name"],
    });
    expect(s.safeParse({ name: "a", age: 3, ok: true }).success).toBe(true);
    // optional fields may be omitted
    expect(s.safeParse({ name: "a" }).success).toBe(true);
    // required field missing
    expect(s.safeParse({ age: 3 }).success).toBe(false);
    // wrong type
    expect(s.safeParse({ name: 5 }).success).toBe(false);
  });

  it("validates arrays with a typed items schema (was z.any())", () => {
    const s = zodSchemaRebuilder({
      type: "object",
      properties: { tags: { type: "array", items: { type: "string" } } },
      required: ["tags"],
    });
    expect(s.safeParse({ tags: ["a", "b"] }).success).toBe(true);
    expect(s.safeParse({ tags: ["a", 2] }).success).toBe(false); // element type enforced
    expect(s.safeParse({ tags: "notarray" }).success).toBe(false);
  });

  it("validates nested objects recursively (was z.any())", () => {
    const s = zodSchemaRebuilder({
      type: "object",
      properties: {
        user: {
          type: "object",
          properties: { id: { type: "integer" }, email: { type: "string" } },
          required: ["id"],
        },
      },
      required: ["user"],
    });
    expect(s.safeParse({ user: { id: 1, email: "x@y.z" } }).success).toBe(true);
    expect(s.safeParse({ user: { id: 1 } }).success).toBe(true); // email optional
    expect(s.safeParse({ user: { email: "x" } }).success).toBe(false); // missing id
    expect(s.safeParse({ user: { id: 1.5 } }).success).toBe(false); // integer enforced
  });

  it("validates an array of nested objects", () => {
    const s = zodSchemaRebuilder({
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: { sku: { type: "string" }, qty: { type: "integer" } },
            required: ["sku", "qty"],
          },
        },
      },
      required: ["items"],
    });
    expect(s.safeParse({ items: [{ sku: "a", qty: 2 }] }).success).toBe(true);
    expect(s.safeParse({ items: [{ sku: "a" }] }).success).toBe(false); // missing qty
  });

  it("enforces enum membership", () => {
    const s = zodSchemaRebuilder({
      type: "object",
      properties: { status: { type: "string", enum: ["open", "closed"] } },
      required: ["status"],
    });
    expect(s.safeParse({ status: "open" }).success).toBe(true);
    expect(s.safeParse({ status: "other" }).success).toBe(false);
  });

  it("strict mode REJECTS unknown keys; default STRIPS them", () => {
    const desc = {
      type: "object" as const,
      properties: { a: { type: "string" as const } },
      required: ["a"],
    };

    const lenient = zodSchemaRebuilder(desc); // default
    const strip = lenient.safeParse({ a: "x", extra: 1 });
    expect(strip.success).toBe(true);
    if (strip.success) expect(strip.data).toEqual({ a: "x" }); // extra silently removed

    const strict = zodSchemaRebuilder(desc, { strict: true });
    expect(strict.safeParse({ a: "x", extra: 1 }).success).toBe(false); // rejected
    expect(strict.safeParse({ a: "x" }).success).toBe(true);
  });

  it("strict mode rejects unknown keys in nested objects too", () => {
    const s = zodSchemaRebuilder(
      {
        type: "object",
        properties: {
          meta: { type: "object", properties: { k: { type: "string" } } },
        },
      },
      { strict: true },
    );
    expect(s.safeParse({ meta: { k: "v" } }).success).toBe(true);
    expect(s.safeParse({ meta: { k: "v", nope: 1 } }).success).toBe(false);
  });

  it("empty object schema stays permissive (no fields specified)", () => {
    const s = zodSchemaRebuilder({ type: "object" }, { strict: true });
    expect(s.safeParse({ anything: 1 }).success).toBe(true);
  });

  it("unknown/absent type falls back to permissive z.any()", () => {
    const s = zodSchemaRebuilder({ type: "object", properties: { x: {} as any } });
    expect(s.safeParse({ x: { anything: [1, 2] } }).success).toBe(true);
  });
});
