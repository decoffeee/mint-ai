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
    // Default local Redis for integration tests; override by exporting the
    // real value before running. Pure unit tests must not depend on this.
    env: {
      VAGENT_REDIS_URL:
        process.env.VAGENT_REDIS_URL ?? "redis://localhost:6379",
    },
  },
});
