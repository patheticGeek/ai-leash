import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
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

// Waiting for an approval, with two tasks to open.
export const TaskThread: Story = {
  args: {
    activity: { attention: "approval" },
    onOpenTask: fn(),
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText("Waiting for you to approve an action"),
    ).toBeInTheDocument();
    await expect(canvas.getByText("cart")).toBeInTheDocument();
    await expect(canvas.getByText("ENG-482")).toBeInTheDocument();
    await userEvent.click(canvas.getByText("Test the totals"));
    await expect(args.onOpenTask).toHaveBeenCalledWith("task-14");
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

export const LeftToCleanUp: Story = {
  args: {
    thread: {
      ...fixtureThreads.cart,
      needsCleanup: true,
    },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("Left something to clean up"),
    ).toBeInTheDocument();
  },
};
