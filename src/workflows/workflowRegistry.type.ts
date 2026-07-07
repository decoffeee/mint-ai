import { z } from "zod";

export const schemaWorkflowNode = z.object({
  id: z.string(),
  kind: z.string(),
  config: z.record(z.string(), z.unknown()).optional(),
});
export type PropWorkflowNode = z.infer<typeof schemaWorkflowNode>;

export const schemaWorkflowEdge = z.object({
  from: z.string(),
  to: z.string(),
});
export type PropWorkflowEdge = z.infer<typeof schemaWorkflowEdge>;

export const schemaWorkflow = z.object({
  id: z.string(),
  entry: z.string(),
  nodes: z.array(schemaWorkflowNode),
  edges: z.array(schemaWorkflowEdge),
});
export type PropWorkflow = z.infer<typeof schemaWorkflow>;

/**
 * Structural validation the Zod schema can't express: node ids are unique, the
 * entry node exists, and every edge references declared nodes. Throws a clear,
 * workflow-scoped error so a malformed workflow fails fast at registration
 * (boot) instead of blowing up mid-run. Edges are `{from, to}` (see edge schema).
 */
export function validateWorkflow(wf: PropWorkflow): void {
  const ids = new Set<string>();
  for (const node of wf.nodes) {
    if (ids.has(node.id)) {
      throw new Error(
        `Workflow "${wf.id}": duplicate node id "${node.id}"`,
      );
    }
    ids.add(node.id);
  }

  if (!ids.has(wf.entry)) {
    throw new Error(
      `Workflow "${wf.id}": entry "${wf.entry}" is not a declared node`,
    );
  }

  for (const edge of wf.edges) {
    if (!ids.has(edge.from)) {
      throw new Error(
        `Workflow "${wf.id}": edge.from "${edge.from}" references an unknown node`,
      );
    }
    if (!ids.has(edge.to)) {
      throw new Error(
        `Workflow "${wf.id}": edge.to "${edge.to}" references an unknown node`,
      );
    }
  }
}
