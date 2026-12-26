import { LayerProvider } from "@astryxdesign/core/Layer";
import { VStack } from "@astryxdesign/core/Stack";
import { Theme } from "@astryxdesign/core/theme";
import type { Preview } from "@storybook/react-vite";
import { themes } from "storybook/theming";
import { themes as astryxThemes, defaultThemeSlug } from "../src/astryx-themes";
import { createStaticUiHost, UiHostProvider } from "../src/host";
import { phoneTheme } from "../src/mobile/phoneTheme";
import "./storybook.css";

// ai-leash is dark-only (see `color-scheme: dark` in storybook.css), so
// stories render in the app's own Astryx theme, the way the desktop app's
// `main.tsx` mounts it, instead of following Storybook's light/dark toggle.
// Every story gets the static `UiHost` (the browser's own APIs); a story
// that checks what a view asks of the host wraps itself in its own
// `UiHostProvider` with spies, which wins.
const host = createStaticUiHost();

const preview: Preview = {
  tags: ["autodocs"],
  parameters: {
    layout: "centered",
    backgrounds: { disable: true },
    controls: { matchers: { color: /(background|color)$/i } },
    docs: {
      canvas: { sourceState: "shown" },
      // Storybook's own docs chrome renders outside the Astryx theme and
      // only takes literal colours, so these approximate the dark theme.
      theme: {
        ...themes.dark,
        appBg: "#101114",
        appContentBg: "#101114",
        appPreviewBg: "#101114",
        barBg: "#0b0c0e",
        appBorderColor: "#26272c",
        textColor: "#e4e4e7",
        colorSecondary: "#3a5f8f",
      },
    },
  },
  decorators: [
    (Story, { title }) => (
      <UiHostProvider host={host}>
        <Theme
          // The phone's screens, at its sizes.
          theme={
            title.startsWith("Mobile/")
              ? phoneTheme
              : astryxThemes[defaultThemeSlug]
          }
          mode="dark"
        >
          <LayerProvider>
            <VStack padding={6}>
              <Story />
            </VStack>
          </LayerProvider>
        </Theme>
      </UiHostProvider>
    ),
  ],
};

export default preview;
