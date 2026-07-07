import { chatModels } from "@/executors/tools/chatModels";
import type { ChatModelsRegistry } from "@/shared/executor-context";

/**
 * Real ChatModelsRegistry backed by the LangChain chat-model instances in
 * src/executors/tools/chatModels. Returns the raw model (which also supports
 * .stream); the ChatModel interface is the minimal contract callers rely on.
 */
export function createModelsService(): ChatModelsRegistry {
  const registry = chatModels as Record<string, any>;
  return {
    getModel: (modelId: string) => registry[modelId] ?? null,
    listModels: () => Object.keys(registry),
  };
}
