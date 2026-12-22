import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { fixtureThreads } from "./navFixtures";
import { ThreadHoverCard } from "./ThreadHoverCard";

const meta = {
  title: "Nav/ThreadHoverCard",
  component: ThreadHoverCard,
  args: {
    thread: fixtureThreads.cart,
    projectName: "shop",
    branchName: "fix/cart-totals",
  },
} satisfies Meta<typeof ThreadHoverCard>;

export default meta;
type Story = StoryObj<typeof meta>;

// A task's thread, waiting for an approval.
export const TaskThread: Story = {
  args: {
    activity: { attention: "approval" },
    task: { status: "in_progress", size: "l", priority: "medium" },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("Waiting for you to approve an action"),
    ).toBeInTheDocument();
    await expect(canvas.getByText("cart")).toBeInTheDocument();
    await expect(canvas.getByText("Size L")).toBeInTheDocument();
  },
};

export const NoProject: Story = {
  args: {
    thread: fixtureThreads.loose,
    projectName: "No project",
    branchName: null,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Home folder")).toBeInTheDocument();
  },
};
