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
 */
export class JsocReplyStreamer {
  private raw = "";
  private phase: "seek" | "value" | "done" = "seek";
  private cursor = 0; // scan position within `raw` during the value phase
  private decoded = ""; // full decoded reply so far (for callers that want it)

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

  /** Feed the next raw chunk; returns the clean text revealed by it (may be ""). */
  push(chunk: string): string {
    if (this.phase === "done" || !chunk) {
      this.raw += chunk ?? "";
      return "";
    }
    this.raw += chunk;

    if (this.phase === "seek") {
      // Locate the value-opening quote of the `reply` key: "reply" ... : ... "
      const key = this.raw.indexOf('"reply"');
      if (key === -1) return "";
      const colon = this.raw.indexOf(":", key + '"reply"'.length);
      if (colon === -1) return "";
      const open = this.raw.indexOf('"', colon + 1);
      if (open === -1) return "";
      this.phase = "value";
      this.cursor = open + 1;
    }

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
