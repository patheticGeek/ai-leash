import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { ThreadDragGhost } from "./ThreadDragGhost";

const meta = {
  title: "Demo/ThreadDragGhost",
  component: ThreadDragGhost,
  parameters: { layout: "fullscreen" },
  args: {
    title: "How drafts should save",
    from: { x: 24, y: 40 },
    to: { x: 360, y: 260 },
    durationMs: 2400,
    arrivesAt: 0.6,
  },
} satisfies Meta<typeof ThreadDragGhost>;

export default meta;
type Story = StoryObj<typeof meta>;

// A picture of a drag: there's nothing in it for a keyboard or a screen
// reader.
export const Dragging: Story = {
  play: async ({ canvas, userEvent }) => {
    const title = canvas.getByText("How drafts should save");
    await expect(title.closest("[aria-hidden]")).not.toBeNull();
    await userEvent.tab();
    await expect(document.body).toHaveFocus();
  },
};

export const OverTheMessageBox: Story = {
  args: { elapsedMs: 1700, isPaused: true },
};
