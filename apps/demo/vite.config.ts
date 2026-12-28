import { fileURLToPath } from "node:url";
import { aiLeashUiPlugins } from "@ai-leash/ui/vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Relative, so the build runs from whatever folder it's served in: the
  // website puts it at /demo/.
  base: "./",
  // The app icon (`logo.svg`), as in the desktop app.
  publicDir: fileURLToPath(
    new URL(".", import.meta.resolve("@ai-leash/theme/logo.svg")),
  ),
  plugins: aiLeashUiPlugins(),
  // Not the desktop app's 1420/1421, so both can run.
  server: { port: 1430 },
  test: {
    environment: "happy-dom",
    setupFiles: ["@ai-leash/ui/testing/happy-dom", "./vitest.setup.ts"],
  },
});
