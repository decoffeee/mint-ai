import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

// Mirrors the tsconfig `@/*` -> `src/*` path alias so tests resolve the same
// module specifiers the app uses at runtime.
export default defineConfig({
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Integration tests share one Redis + Postgres; run files serially so they
    // don't contend (e.g. one file obliterating a queue another is using).
    fileParallelism: false,
    // Default local Redis for integration tests; override by exporting the
    // real value before running. Pure unit tests must not depend on this.
    // Dummy provider keys let modules that eagerly construct LangChain chat
    // models (src/executors/tools/chatModels) be imported without real keys —
    // tests never make network calls. (The eager construction is itself a
    // fragility slated for the Phase 2/3 chatModels factory.)
    env: {
      MINT_REDIS_URL:
        process.env.MINT_REDIS_URL ??
        process.env.VAGENT_REDIS_URL ??
        "redis://localhost:6379",
      MINT_DATABASE_URL:
        process.env.MINT_DATABASE_URL ??
        "postgresql://decoffee@localhost:5432/mint_ai",
      DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY ?? "test-deepseek-key",
      OPENAI_API_KEY: process.env.OPENAI_API_KEY ?? "test-openai-key",
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ?? "test-anthropic-key",
    },
  },
});
