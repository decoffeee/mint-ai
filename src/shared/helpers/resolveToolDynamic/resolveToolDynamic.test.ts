import { describe, it, expect } from "vitest";
import { resolveToolConfig } from "./index";

describe("resolveToolConfig", () => {
  it("URL-encodes fromAI values substituted into the url", () => {
    const out = resolveToolConfig(
      { url: "https://api.x/cat/${{fromAI(category)}}", method: "GET" },
      { category: "home & garden" },
    );
    expect(out.url).toBe("https://api.x/cat/home%20%26%20garden");
  });

  it("does NOT encode fromAI values in query/body/headers", () => {
    const out = resolveToolConfig(
      {
        url: "https://api.x",
        query: { q: "${{fromAI(term)}}" },
        body: { note: "${{fromAI(term)}}" },
        headers: { "x-h": "${{fromAI(term)}}" },
      },
      { term: "a & b" },
    );
    expect(out.query.q).toBe("a & b");
    expect(out.body.note).toBe("a & b");
    expect(out.headers["x-h"]).toBe("a & b");
  });

  it("substitutes empty string for an unsupplied key", () => {
    const out = resolveToolConfig(
      { url: "https://api.x/${{fromAI(missing)}}" },
      {},
    );
    expect(out.url).toBe("https://api.x/");
  });
});
