import { execSync } from "node:child_process";
import { aiLeashUiPlugins } from "@ai-leash/ui/vite";
import { defineConfig } from "vitest/config";

// As the desktop's: shown in the settings' Build card.
function commitHash() {
  try {
    return execSync("git rev-parse --short HEAD").toString().trim();
  } catch {
    return "unknown";
  }
}

export default defineConfig({
  plugins: aiLeashUiPlugins(),
  define: { __COMMIT_HASH__: JSON.stringify(commitHash()) },
  // Not the desktop app's 1420/1421 nor the demo's 1430, so all can run.
  // `tauri android dev` sets the host a phone on the network reaches it at.
  server: {
    port: 1440,
    strictPort: true,
    host: process.env.TAURI_DEV_HOST ?? false,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  test: {
    environment: "happy-dom",
    setupFiles: ["@ai-leash/ui/testing/happy-dom"],
  },
});
