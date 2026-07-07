import type {
  ChatModelsRegistry,
  MetricsCollector,
  MemoryStore,
  ToolService,
} from "@/shared/executor-context";
import { createModelsService } from "./models";
import { createMemoryService } from "./memory";
import { createMetricsService } from "./metrics";
import { createToolService } from "./tools";

export type Services = {
  models: ChatModelsRegistry;
  memory: MemoryStore;
  metrics: MetricsCollector;
  tools: ToolService;
};

/**
 * Compose the real service layer injected into every ExecutorContext.
 * Replaces the no-op stubs the worker used to build inline.
 */
export function createServices(): Services {
  return {
    models: createModelsService(),
    memory: createMemoryService(),
    metrics: createMetricsService(),
    tools: createToolService(),
  };
}
