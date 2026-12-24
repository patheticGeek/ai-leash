import { aiLeashUiPlugins } from "@ai-leash/ui/vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: aiLeashUiPlugins(),
  // Not the desktop app's 1420/1421 nor the demo's 1430, so all can run.
  // `tauri android dev` sets the host a phone on the network reaches it at.
  server: {
    port: 1440,
    strictPort: true,
    host: process.env.TAURI_DEV_HOST ?? false,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  test: { environment: "happy-dom" },
});
