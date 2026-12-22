import { defineConfig } from "vitest/config";
import { aiLeashUiPlugins } from "./src/vite.ts";

// Tests compile ui the way the apps do (StyleX with the `al` prefix, the
// React Compiler) and run in happy-dom: the `*.test.ts` files next to their
// modules, and each story's play function through Storybook's portable
// stories (`composeStories`, see `vitest.setup.ts`).
export default defineConfig({
  plugins: aiLeashUiPlugins(),
  test: {
    environment: "happy-dom",
    setupFiles: ["./vitest.setup.ts"],
  },
});
