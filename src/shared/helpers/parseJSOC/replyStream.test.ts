import { describe, it, expect } from "vitest";
import { JsocReplyStreamer } from "./replyStream";

/** Feed `raw` split into chunks of size `n`, collecting every emitted delta. */
function streamInChunks(raw: string, n: number): { emitted: string; text: string; complete: boolean } {
  const s = new JsocReplyStreamer();
  let emitted = "";
  for (let i = 0; i < raw.length; i += n) {
    emitted += s.push(raw.slice(i, i + n));
  }
  return { emitted, text: s.text, complete: s.complete };
}

const JSOC = (reply: string) =>
  JSON.stringify({ v: "jsoc-1", reply, summary: { phase: "p", intent: "i" } });

describe("JsocReplyStreamer", () => {
  it("emits only the reply text, never the JSON scaffolding", () => {
    const raw = JSOC("Hello there!");
    const { emitted } = streamInChunks(raw, raw.length); // one shot
    expect(emitted).toBe("Hello there!");
  });

  it("is invariant to chunk size (1..full) — same clean text every time", () => {
    const reply = "The categories are Electronics, Fashion, and Home.";
    const raw = JSOC(reply);
    for (let n = 1; n <= raw.length; n++) {
      const { emitted, text, complete } = streamInChunks(raw, n);
      expect(emitted, `chunk size ${n}`).toBe(reply);
      expect(text, `chunk size ${n}`).toBe(reply);
      expect(complete, `chunk size ${n}`).toBe(true);
    }
  });

  it("decodes JSON escapes (quotes, newline, tab) across chunk boundaries", () => {
    const reply = 'She said "hi"\nand\tleft.';
    const raw = JSOC(reply);
    for (const n of [1, 2, 3, 5, raw.length]) {
      expect(streamInChunks(raw, n).emitted, `chunk size ${n}`).toBe(reply);
    }
  });

  it("decodes \\uXXXX escapes split across chunks", () => {
    // Force a unicode escape in the JSON by encoding a char JSON.stringify keeps literal.
    const raw = '{"v":"jsoc-1","reply":"caf\\u00e9","summary":{}}';
    for (const n of [1, 2, 4, 7, raw.length]) {
      expect(streamInChunks(raw, n).emitted, `chunk size ${n}`).toBe("café");
    }
  });

  it("stops at the closing quote and ignores the trailing summary", () => {
    const raw = JSOC("done");
    const s = new JsocReplyStreamer();
    s.push(raw);
    expect(s.text).toBe("done");
    expect(s.complete).toBe(true);
    // Extra trailing tokens after completion emit nothing.
    expect(s.push('garbage {"summary":"reply"}')).toBe("");
    expect(s.text).toBe("done");
  });

  it("does not emit anything before the reply value opens", () => {
    const s = new JsocReplyStreamer();
    expect(s.push('{"v":"jsoc-1",')).toBe("");
    expect(s.push('"reply"')).toBe("");
    expect(s.push(':"')).toBe("");
    expect(s.push("Hi")).toBe("Hi");
  });

  it("handles an empty reply string", () => {
    const raw = JSOC("");
    const { emitted, complete } = streamInChunks(raw, 1);
    expect(emitted).toBe("");
    expect(complete).toBe(true);
  });

  it("ignores an escaped quoted \\\"reply\\\" token in an earlier field's value", () => {
    // Structural scan must not lock onto the `"reply"` bytes inside the note value.
    const raw = '{"summary":{"note":"say \\"reply\\" now"},"reply":"hi"}';
    for (const n of [1, 2, 3, 5, 9, raw.length]) {
      expect(streamInChunks(raw, n).emitted, `chunk size ${n}`).toBe("hi");
    }
  });

  it("ignores a NESTED reply key and locks onto the top-level one", () => {
    const raw = '{"summary":{"reply":"nested"},"reply":"real"}';
    for (const n of [1, 2, 4, 8, raw.length]) {
      expect(streamInChunks(raw, n).emitted, `chunk size ${n}`).toBe("real");
    }
  });

  it("handles reply appearing after summary (key order independent)", () => {
    const raw = '{"v":"jsoc-1","summary":{"phase":"p","intent":"i"},"reply":"after summary"}';
    for (const n of [1, 3, 7, raw.length]) {
      expect(streamInChunks(raw, n).emitted, `chunk size ${n}`).toBe("after summary");
    }
  });

  it("tolerates a non-JSON prefix before the object (fences/chatter)", () => {
    const raw = 'Sure, here: {"v":"jsoc-1","reply":"ok","summary":{}}';
    expect(streamInChunks(raw, 4).emitted).toBe("ok");
  });
});
