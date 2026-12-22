import type { StorybookConfig } from "@storybook/react-vite";
import { mergeConfig } from "vite";
import { aiLeashUiPlugins } from "../src/vite.ts";

const config: StorybookConfig = {
  stories: ["../src/**/*.stories.@(ts|tsx)"],
  addons: ["@storybook/addon-docs"],
  framework: "@storybook/react-vite",
  // There's no vite.config.ts here: the stories compile with the same
  // plugins every app uses for ui (StyleX with the `al` prefix, the React
  // Compiler), from `@ai-leash/ui/vite`.
  viteFinal: (config) => mergeConfig(config, { plugins: aiLeashUiPlugins() }),
};

export default config;
