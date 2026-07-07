import { getChatModel, listChatModels } from "@/executors/tools/chatModels";
import type { ChatModelsRegistry } from "@/shared/executor-context";

/**
 * Real ChatModelsRegistry backed by the chat-model factory. Models are built
 * lazily and cached per (key, temperature), so a per-node temperature is
 * honored. Returns the raw LangChain model (which also supports .stream).
 */
export function createModelsService(): ChatModelsRegistry {
  return {
    getModel: (modelId: string, opts?: { temperature?: number }) =>
      getChatModel(modelId, opts?.temperature),
    listModels: () => listChatModels(),
  };
}
