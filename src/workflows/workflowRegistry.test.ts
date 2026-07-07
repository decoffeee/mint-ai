import { describe, it, expect } from "vitest";
import { validateWorkflow, PropWorkflow } from "./workflowRegistry.type";

const base: PropWorkflow = {
  id: "test.wf",
  entry: "a",
  nodes: [
    { id: "a", kind: "system.guardPolicy" },
    { id: "b", kind: "agents.reasoning" },
  ],
  edges: [{ from: "a", to: "b" }],
};

describe("validateWorkflow", () => {
  it("accepts a well-formed workflow", () => {
    expect(() => validateWorkflow(base)).not.toThrow();
  });

  it("rejects an entry that is not a declared node", () => {
    expect(() =>
      validateWorkflow({ ...base, entry: "missing" }),
    ).toThrow(/entry "missing" is not a declared node/);
  });

  it("rejects an edge.from referencing an unknown node", () => {
    expect(() =>
      validateWorkflow({ ...base, edges: [{ from: "ghost", to: "b" }] }),
    ).toThrow(/edge\.from "ghost" references an unknown node/);
  });

  it("rejects an edge.to referencing an unknown node", () => {
    expect(() =>
      validateWorkflow({ ...base, edges: [{ from: "a", to: "ghost" }] }),
    ).toThrow(/edge\.to "ghost" references an unknown node/);
  });

  it("rejects duplicate node ids", () => {
    expect(() =>
      validateWorkflow({
        ...base,
        nodes: [
          { id: "a", kind: "system.guardPolicy" },
          { id: "a", kind: "agents.reasoning" },
        ],
      }),
    ).toThrow(/duplicate node id "a"/);
  });
});

describe("registered workflows", () => {
  it("registers all four shipped workflows without throwing", async () => {
    // Importing the registry runs registerWorkflow (parse + validate) for each
    // shipped workflow; a validation failure would throw here.
    const { getWorkflow } = await import("./index");
    for (const id of [
      "momo.salesbot",
      "business.onboarding",
      "joker.chatbot",
      "deepseek.reasoning",
    ]) {
      expect(getWorkflow(id), `workflow ${id} should be registered`).toBeTruthy();
    }
  });
});
