import { z, ZodType } from "zod";

/**
 * JSON-schema-ish descriptor understood by {@link zodSchemaRebuilder}. A recursive
 * subset of JSON Schema: primitives, `enum`, `array` (with `items`), and nested
 * `object` (with `properties`/`required`). Matches what `describeOutputSchema`
 * can tell the model — so the validator no longer lags the prompt (a nested or
 * array field previously degraded to `z.any()` and went unvalidated).
 */
export type PropZodSchemaRebuilder = {
  type?: "string" | "number" | "integer" | "boolean" | "null" | "array" | "object";
  description?: string;
  /** Allowed literal values (JSON Schema `enum`); wins over `type`. */
  enum?: Array<string | number | boolean>;
  /** Element schema for `type: "array"`. */
  items?: PropZodSchemaRebuilder;
  /** Field schemas for `type: "object"`. */
  properties?: Record<string, PropZodSchemaRebuilder>;
  /** Names of required object fields (others are `.optional()`). */
  required?: string[];
};

export type ZodRebuildOptions = {
  /**
   * Reject unknown object keys instead of silently stripping them. Use for
   * structured OUTPUT (exactness matters); leave off for tool ARGS, where the
   * model may over-provide and lenient stripping is the safer default.
   */
  strict?: boolean;
};

const withDescription = (t: ZodType<any>, d?: string): ZodType<any> =>
  d ? t.describe(d) : t;

function buildObject(
  desc: PropZodSchemaRebuilder,
  opts: ZodRebuildOptions,
): ZodType<any> {
  const props = desc.properties ?? {};
  // No declared fields → stay permissive (mirrors "no fields specified" in the
  // prompt); a strict empty object would reject every key.
  if (Object.keys(props).length === 0) return z.object({});

  const required = new Set(desc.required ?? []);
  const shape: Record<string, ZodType<any>> = {};
  for (const [key, spec] of Object.entries(props)) {
    let field = build(spec, opts);
    if (!required.has(key)) field = field.optional();
    shape[key] = field;
  }
  const obj = z.object(shape);
  return opts.strict ? obj.strict() : obj;
}

/** Recursively convert a descriptor node into a Zod schema. */
function build(
  desc: PropZodSchemaRebuilder | undefined,
  opts: ZodRebuildOptions,
): ZodType<any> {
  if (!desc || typeof desc !== "object") return z.any();

  // `enum` constrains to a fixed set of literals, regardless of `type`.
  if (Array.isArray(desc.enum) && desc.enum.length > 0) {
    const literals = desc.enum.map((v) => z.literal(v as any));
    const union =
      literals.length === 1 ? literals[0] : z.union(literals as any);
    return withDescription(union, desc.description);
  }

  let field: ZodType<any>;
  switch (desc.type) {
    case "string":
      field = z.string();
      break;
    case "number":
      field = z.number();
      break;
    case "integer":
      field = z.number().int();
      break;
    case "boolean":
      field = z.boolean();
      break;
    case "null":
      field = z.null();
      break;
    case "array":
      field = z.array(desc.items ? build(desc.items, opts) : z.any());
      break;
    case "object":
      field = buildObject(desc, opts);
      break;
    default:
      // Unknown/absent type — stay permissive (backward-compatible fallback).
      field = z.any();
  }
  return withDescription(field, desc.description);
}

/**
 * Convert a JSON-safe schema descriptor into a Zod schema. Handles primitives,
 * enums, arrays, and nested objects recursively (previously anything beyond a
 * flat string/number/boolean became `z.any()`). Pass `{ strict: true }` to
 * reject unknown object keys.
 */
export function zodSchemaRebuilder(
  desc: PropZodSchemaRebuilder,
  opts: ZodRebuildOptions = {},
): ZodType<any> {
  return build(desc, opts);
}
