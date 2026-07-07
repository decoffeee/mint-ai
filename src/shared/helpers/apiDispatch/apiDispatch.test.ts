import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server } from "node:http";
import { apiDispatch } from "./index";

let server: Server;
let base: string;
const seen: Array<{ method: string; url: string; body: string }> = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ method: req.method ?? "", url: req.url ?? "", body });
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: true, method: req.method }));
    });
  });
  await new Promise<void>((r) => server.listen(0, r));
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

describe("apiDispatch sends the correct HTTP verb", () => {
  it("GET puts params in the query string and sends no body", async () => {
    const res = await apiDispatch.get(`${base}/x`, { a: "1 2" });
    expect(res.status).toBe(200);
    const last = seen.at(-1)!;
    expect(last.method).toBe("GET");
    expect(last.url).toBe("/x?a=1%202");
    expect(last.body).toBe("");
  });

  it.each(["post", "put", "patch", "delete"] as const)(
    "%s sends its own verb with a JSON body (not POST)",
    async (verb) => {
      const res = await apiDispatch[verb](`${base}/y`, { hello: "world" });
      expect(res.status).toBe(200);
      const last = seen.at(-1)!;
      expect(last.method).toBe(verb.toUpperCase());
      expect(JSON.parse(last.body)).toEqual({ hello: "world" });
    },
  );
});
