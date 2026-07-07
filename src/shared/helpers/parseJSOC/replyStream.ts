/**
 * Incremental extractor for the `reply` string of a streaming JSOC object.
 *
 * The reasoning node streams the model's raw output token-by-token. Because the
 * model is instructed to emit JSOC (`{"v":"jsoc-1","reply":"...","summary":{…}}`),
 * forwarding those raw tokens to SSE shows the client JSON scaffolding
 * (`{"v":"jsoc-1","reply":"H`) instead of clean text. This streamer consumes the
 * same raw chunks and returns ONLY the newly-revealed, unescaped characters of
 * the `reply` value — so a client sees clean prose as it arrives.
 *
 * It is deliberately tolerant: it never throws, tolerates chunk boundaries that
 * split the key, the opening quote, or a JSON escape (`\n`, `\uXXXX`), and stops
 * at the closing quote. The authoritative parse still happens once at the end via
 * `parseJsoc` — this is a display concern only.
 *
 * The `reply` key is located by a structural scan (string/escape/brace-depth
 * aware) that only locks onto it as a DEPTH-1 object key — so an escaped
 * `\"reply\"` token inside another field's value, or a nested `reply` key, can't
 * cause a wrong lock. A plain `indexOf('"reply"')` would.
 */
export class JsocReplyStreamer {
  private raw = "";
  private phase: "seek" | "value" | "done" = "seek";
  private cursor = 0; // scan position within `raw` during the value phase
  private decoded = ""; // full decoded reply so far (for callers that want it)

  // ── Seek-phase scanner state (persists across chunks) ──
  private sp = 0; // structural scan position within `raw`
  private depth = 0; // object/array nesting depth (root object is depth 1)
  private inStr = false; // currently inside a JSON string
  private esc = false; // previous char was a backslash (inside a string)
  private keyPos = false; // at depth 1, the next string is an object key
  private capturingKey = false; // accumulating a depth-1 key name into keyBuf
  private keyBuf = "";
  private afterReplyKey: "no" | "await-colon" | "await-open" = "no";

  private static readonly ESCAPES: Record<string, string> = {
    n: "\n",
    t: "\t",
    r: "\r",
    b: "\b",
    f: "\f",
    '"': '"',
    "\\": "\\",
    "/": "/",
  };

  /**
   * Structurally scan for the depth-1 `reply` key and, on finding its value's
   * opening quote, flip to the `value` phase with `cursor` at the first value
   * char. Resumable across chunks (all scan state is on `this`).
   */
  private seek(): void {
    while (this.sp < this.raw.length) {
      const c = this.raw[this.sp];
      if (this.inStr) {
        if (this.esc) {
          this.esc = false;
          if (this.capturingKey) this.keyBuf += c;
        } else if (c === "\\") {
          this.esc = true;
        } else if (c === '"') {
          this.inStr = false;
          if (this.capturingKey) {
            this.capturingKey = false;
            this.keyPos = false;
            if (this.keyBuf === "reply") this.afterReplyKey = "await-colon";
          }
        } else if (this.capturingKey) {
          this.keyBuf += c;
        }
        this.sp++;
        continue;
      }

      switch (c) {
        case '"':
          if (this.afterReplyKey === "await-open") {
            // This quote opens the reply value — hand off to the value decoder.
            this.phase = "value";
            this.cursor = this.sp + 1;
            this.sp++;
            return;
          }
          this.inStr = true;
          if (this.depth === 1 && this.keyPos) {
            this.capturingKey = true;
            this.keyBuf = "";
          }
          break;
        case "{":
        case "[":
          this.depth++;
          if (c === "{" && this.depth === 1) this.keyPos = true; // root → expect key
          break;
        case "}":
        case "]":
          this.depth--;
          break;
        case ",":
          if (this.depth === 1) this.keyPos = true; // next depth-1 token is a key
          break;
        case ":":
          if (this.depth === 1) this.keyPos = false;
          if (this.afterReplyKey === "await-colon") this.afterReplyKey = "await-open";
          break;
        // whitespace / anything else: skip
      }
      this.sp++;
    }
  }

  /** Feed the next raw chunk; returns the clean text revealed by it (may be ""). */
  push(chunk: string): string {
    if (this.phase === "done" || !chunk) {
      this.raw += chunk ?? "";
      return "";
    }
    this.raw += chunk;

    if (this.phase === "seek") this.seek();
    if (this.phase !== "value") return ""; // still seeking

    let emit = "";
    while (this.cursor < this.raw.length) {
      const c = this.raw[this.cursor];
      if (c === "\\") {
        // Need the escape's payload; if it's not all here yet, wait for more.
        if (this.cursor + 1 >= this.raw.length) break;
        const e = this.raw[this.cursor + 1];
        if (e === "u") {
          if (this.cursor + 6 > this.raw.length) break; // wait for \uXXXX
          const hex = this.raw.slice(this.cursor + 2, this.cursor + 6);
          const code = parseInt(hex, 16);
          emit += Number.isNaN(code) ? "" : String.fromCharCode(code);
          this.cursor += 6;
        } else {
          emit += JsocReplyStreamer.ESCAPES[e] ?? e;
          this.cursor += 2;
        }
      } else if (c === '"') {
        this.phase = "done";
        this.cursor += 1;
        break;
      } else {
        emit += c;
        this.cursor += 1;
      }
    }

    this.decoded += emit;
    return emit;
  }

  /** The full decoded reply text seen so far. */
  get text(): string {
    return this.decoded;
  }

  /** Whether the closing quote of the reply value has been reached. */
  get complete(): boolean {
    return this.phase === "done";
  }
}
