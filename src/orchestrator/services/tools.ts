import { executorRegistry } from "@/executors";
import type { ToolService, ToolHandler } from "@/shared/executor-context";

/**
 * Real ToolService — resolves a configured tool name/type to its handler in the
 * executor registry (e.g. "apicall" → toolApiCall). Non-function entries such
 * as `chatModels` are ignored.
 */
export function createToolService(): ToolService {
  const tools = executorRegistry.tools as Record<string, unknown>;
  return {
    resolve: (nameOrType: string): ToolHandler | undefined => {
      const handler = tools[nameOrType];
      return typeof handler === "function"
        ? (handler as ToolHandler)
        : undefined;
    },
  };
}
