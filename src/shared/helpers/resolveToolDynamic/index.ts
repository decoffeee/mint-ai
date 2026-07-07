// src/shared/helpers/resolveToolConfig.ts

/**
 * Replace placeholders like ${{fromAI(key)}} with values from args, recursively.
 *
 * Values substituted into the `url` are URL-encoded (they come from the model
 * and can contain spaces, `&`, `/`, etc. that would otherwise break or
 * manipulate the URL). Values in headers/query/body are left raw — query values
 * are encoded later by the dispatcher, and body values are JSON-serialized.
 *
 * Note: `${{fromAI(key)}}` only resolves if the tool declares `key` in its
 * `config.schema` (otherwise the model never supplies it → empty string).
 */
export function resolveToolConfig<T extends Record<string, any>>(
  config: T,
  args: Record<string, any>,
): T {
  const makeReplacer =
    (encode: boolean) =>
    (val: any): any => {
      if (typeof val === "string") {
        return val.replace(/\${{fromAI\((.*?)\)}}/g, (_, key) => {
          const raw = args[String(key).trim()];
          if (raw === undefined) return "";
          return encode ? encodeURIComponent(String(raw)) : String(raw);
        });
      }
      if (Array.isArray(val)) return val.map(makeReplacer(encode));
      if (val && typeof val === "object") {
        return Object.fromEntries(
          Object.entries(val).map(([k, v]) => [k, makeReplacer(encode)(v)]),
        );
      }
      return val;
    };

  const plain = makeReplacer(false);
  const urlEncoded = makeReplacer(true);

  const result: Record<string, any> = {};
  for (const [k, v] of Object.entries(config)) {
    result[k] = k === "url" ? urlEncoded(v) : plain(v);
  }
  return result as T;
}
