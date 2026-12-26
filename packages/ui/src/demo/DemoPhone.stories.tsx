import type { Meta, StoryObj } from "@storybook/react-vite";
import { Bird, Cat, Soup } from "lucide-react";
import { expect, fn } from "storybook/test";
import { TakeoverScreen } from "../mobile";
import {
  connection,
  permission,
  projects,
  threads,
} from "../mobile/storyFixtures";
import { DemoPhone } from "./DemoPhone";

const meta = {
  title: "Demo/DemoPhone",
  component: DemoPhone,
  parameters: { layout: "fullscreen" },
  args: {
    videos: [
      { icon: Cat, color: "pink", caption: "My cat reviews every box I own" },
      { icon: Soup, color: "orange", caption: "I put my soup in ABC order" },
      { icon: Bird, color: "blue", caption: "Asking a duck for directions" },
    ],
    swipes: 1,
  },
} satisfies Meta<typeof DemoPhone>;

export default meta;
type Story = StoryObj<typeof meta>;

// The feed is a picture: there's nothing in it for a keyboard or a screen
// reader.
export const Feed: Story = {
  play: async ({ canvas, userEvent }) => {
    const caption = canvas.getByText("I put my soup in ABC order");
    await expect(caption.closest("[aria-hidden]")).not.toBeNull();
    await userEvent.tab();
    await expect(document.body).toHaveFocus();
  },
};

const onDismiss = fn();

// The phone app's own screen, over the feed.
export const TakenOver: Story = {
  args: {
    takeover: (
      <TakeoverScreen
        connection={connection}
        projects={projects}
        threads={threads}
        prompts={[permission]}
        onAnswerPermission={fn()}
        onAnswerQuestion={fn()}
        onDismiss={onDismiss}
      />
    ),
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText("An agent needs you")).toBeVisible();
    // The prompt takes the focus itself, after the way out of it.
    await userEvent.tab({ shift: true });
    await expect(canvas.getByRole("button", { name: "Not now" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(onDismiss).toHaveBeenCalled();
  },
};

export const Notified: Story = {
  args: {
    notice: {
      from: "studio-laptop",
      title: "Prepare the release checklist",
      text: "Finished",
    },
    isCentred: true,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("status")).toHaveTextContent("Finished");
  },
};
