import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Test against acp-core's sources, so no build is needed first (the
    // typecheck does the same through the `@ai-leash/source` condition).
    alias: {
      "@ai-leash/acp-core": fileURLToPath(
        new URL("../acp-core/src/index.ts", import.meta.url),
      ),
    },
  },
  test: { include: ["test/**/*.test.ts"] },
});
