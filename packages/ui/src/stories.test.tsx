// Runs every story's play function (`composeStories`, Storybook's portable
// stories) under vitest, with the decorators from `.storybook/preview.tsx`
// (`vitest.setup.ts`); each run unmounts the one before. A story without a
// `play` isn't run here. Add a play
// test to each exported view's stories: keyboard first (Tab, arrows, Enter,
// Space, Esc), then what it shows.

import { composeStories } from "@storybook/react-vite";
import { describe, it } from "vitest";

type StoriesModule = Parameters<typeof composeStories>[0];
// What a composed story offers here, whatever its args.
type ComposedStory = { play?: unknown; run: () => Promise<void> };

const modules = import.meta.glob<StoriesModule>("./**/*.stories.tsx", {
  eager: true,
});

for (const [path, module] of Object.entries(modules)) {
  const stories = Object.entries(
    composeStories(module) as Record<string, ComposedStory>,
  ).filter(([, story]) => story.play);
  if (stories.length === 0) continue;
  describe(path, () => {
    for (const [name, story] of stories) {
      it(name, () => story.run());
    }
  });
}
