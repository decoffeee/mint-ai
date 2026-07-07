import "dotenv/config";
import { ChatDeepSeek } from "@langchain/deepseek";
import { ChatAnthropic } from "@langchain/anthropic";
import { ChatOpenAI } from "@langchain/openai";

/**
 * Config-driven chat-model factory.
 *
 * Models are built lazily and cached per (key, temperature), so `temperature`
 * configured on a reasoning node is actually honored — LangChain providers read
 * temperature from the CONSTRUCTOR, not from invoke call-options. Lazy
 * construction also means importing this module doesn't require every provider's
 * API key up front.
 */
type Provider = "deepseek" | "anthropic" | "openai";

const MODEL_SPECS: Record<string, { provider: Provider; model: string }> = {
  "deepseek.chat": { provider: "deepseek", model: "deepseek-chat" },
  "deepseek.reasoner": { provider: "deepseek", model: "deepseek-reasoner" },
  "claude.sonnet": { provider: "anthropic", model: "claude-sonnet-4-6" },
  "claude.opus": { provider: "anthropic", model: "claude-opus-4-8" },
  "claude.haiku": { provider: "anthropic", model: "claude-haiku-4-5-20251001" },
  "openai.gpt4o": { provider: "openai", model: "gpt-4o" },
  "openai.gpt4o-mini": { provider: "openai", model: "gpt-4o-mini" },
};

export const DEFAULT_TEMPERATURE = 0.7;

const cache = new Map<string, any>();

function construct(spec: { provider: Provider; model: string }, temperature: number) {
  switch (spec.provider) {
    case "deepseek":
      return new ChatDeepSeek({ model: spec.model, temperature, apiKey: process.env.DEEPSEEK_API_KEY });
    case "anthropic":
      return new ChatAnthropic({ model: spec.model, temperature, apiKey: process.env.ANTHROPIC_API_KEY });
    case "openai":
      return new ChatOpenAI({ model: spec.model, temperature, apiKey: process.env.OPENAI_API_KEY });
  }
}

/** Get (and cache) a chat model by registry key at the given temperature. */
export function getChatModel(key: string, temperature = DEFAULT_TEMPERATURE): any | null {
  const spec = MODEL_SPECS[key];
  if (!spec) return null;
  const cacheKey = `${key}@${temperature}`;
  let model = cache.get(cacheKey);
  if (!model) {
    model = construct(spec, temperature);
    cache.set(cacheKey, model);
  }
  return model;
}

export function listChatModels(): string[] {
  return Object.keys(MODEL_SPECS);
}
