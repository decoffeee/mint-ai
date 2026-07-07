import { describe, it, expect } from "vitest";
import { getChatModel, listChatModels } from "./factory";

describe("chat model factory", () => {
  it("lists the known model keys", () => {
    const keys = listChatModels();
    expect(keys).toContain("deepseek.chat");
    expect(keys).toContain("claude.sonnet");
    // deepseek.reasoner is a distinct model, not an alias of deepseek.chat
    expect(keys).toContain("deepseek.reasoner");
  });

  it("returns null for an unknown key", () => {
    expect(getChatModel("nope.nope")).toBeNull();
  });

  it("caches per (key, temperature) and honors the temperature", () => {
    const cold = getChatModel("deepseek.chat", 0.2);
    const hot = getChatModel("deepseek.chat", 0.9);
    const coldAgain = getChatModel("deepseek.chat", 0.2);

    expect(cold).not.toBe(hot); // different temperature → different instance
    expect(cold).toBe(coldAgain); // same (key,temp) → cached
    expect((cold as any).temperature).toBe(0.2); // constructor value honored
    expect((hot as any).temperature).toBe(0.9);
  });

  it("deepseek.reasoner uses the reasoner model (not deepseek-chat)", () => {
    const m = getChatModel("deepseek.reasoner");
    expect((m as any).model ?? (m as any).modelName).toBe("deepseek-reasoner");
  });
});
