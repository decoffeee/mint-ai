import { describe, it, expect } from "vitest";
import {
  createExecutorError,
  shouldRetry,
  validationError,
  configError,
  providerError,
  toolError,
  timeoutError,
} from "@/shared/executor-context";
import { decideFailure, serializeExecutorError } from "./failure";

const RETRY_CTX = { nodeId: "n1", attemptsMade: 0, maxAttempts: 5 };

describe("shouldRetry", () => {
  it("retries when retryable is true", () => {
    expect(shouldRetry({ retryable: true })).toBe(true);
  });

  it("does NOT retry when retryable is explicitly false", () => {
    expect(shouldRetry({ retryable: false })).toBe(false);
  });

  it("treats missing retryable as retryable (fail-open)", () => {
    expect(shouldRetry({ retryable: undefined })).toBe(true);
    expect(shouldRetry({})).toBe(true);
  });
});

describe("explicit error constructors pin retryability", () => {
  it("validation/config errors are non-retryable", () => {
    expect(shouldRetry(validationError("bad input"))).toBe(false);
    expect(shouldRetry(configError("bad config"))).toBe(false);
  });

  it("provider/tool/timeout errors are retryable", () => {
    expect(shouldRetry(providerError("llm down"))).toBe(true);
    expect(shouldRetry(toolError("api hiccup"))).toBe(true);
    expect(shouldRetry(timeoutError("too slow"))).toBe(true);
  });

  it("callers can override the default (e.g. a 4xx tool response)", () => {
    expect(shouldRetry(toolError("404", { retryable: false }))).toBe(false);
  });
});

describe("decideFailure", () => {
  it("case 1: non-retryable error does NOT retry and emits node.failed + run.failed", () => {
    const err = validationError("bad input", { nodeId: "n1" });
    const decision = decideFailure(err, RETRY_CTX);

    expect(decision.retry).toBe(false);
    expect(decision.events.map((e) => e.type)).toEqual([
      "node.failed",
      "run.failed",
    ]);
  });

  it("case 2: retryable error retries and keeps the error code intact", () => {
    const err = providerError("llm down", { nodeId: "n1" });
    const decision = decideFailure(err, RETRY_CTX);

    expect(decision.retry).toBe(true);
    // node.failed is emitted, but run.failed is withheld while retries remain
    expect(decision.events.map((e) => e.type)).toEqual(["node.failed"]);
    expect(decision.events[0].data.error.code).toBe("LLM_ERROR");
  });

  it("case 3: missing retryable defaults to retryable", () => {
    const err = createExecutorError("SOMETHING_ODD", "unknown", {
      retryable: undefined,
    });
    // createExecutorError fills retryable from the code default; force the
    // undefined case to prove the fail-open path.
    (err as { retryable?: boolean }).retryable = undefined;
    const decision = decideFailure(err, RETRY_CTX);

    expect(decision.retry).toBe(true);
  });

  it("case 4: retryable error becomes terminal once attempts are exhausted", () => {
    const err = providerError("llm down", { nodeId: "n1" });
    const lastAttempt = decideFailure(err, {
      nodeId: "n1",
      attemptsMade: 4,
      maxAttempts: 5,
    });

    expect(lastAttempt.retry).toBe(false);
    expect(lastAttempt.events.map((e) => e.type)).toEqual([
      "node.failed",
      "run.failed",
    ]);
  });

  it("serializes only JSON-safe fields, dropping cause/context", () => {
    const err = createExecutorError("TOOL_ERROR", "boom", {
      nodeId: "n2",
      cause: new Error("inner"),
      context: { huge: "payload" },
    });
    const slim = serializeExecutorError(err);

    expect(slim).toEqual({
      code: "TOOL_ERROR",
      message: "boom",
      retryable: true,
      nodeId: "n2",
    });
  });
});
