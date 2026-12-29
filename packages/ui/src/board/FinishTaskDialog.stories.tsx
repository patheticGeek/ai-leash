import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen } from "storybook/test";
import FinishTaskDialog from "./FinishTaskDialog";

const meta = {
  title: "Board/FinishTaskDialog",
  component: FinishTaskDialog,
  args: {
    pending: {
      taskNumber: 12,
      uncommitted: [" M src/cart.ts"],
      unmergedCommits: ["3f2a1c0 Round the total"],
      threadsToCleanUp: ["t"],
    },
    error: null,
    isWorking: false,
    onConfirm: fn(),
    onCleanUp: fn(),
    onClose: fn(),
  },
} satisfies Meta<typeof FinishTaskDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

// Something is left to clean up, and what goes with the worktree.
export const Task: Story = {
  play: async ({ args, userEvent }) => {
    await expect(
      await screen.findByText(/Task 12's thread left something to clean up/),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect(args.onClose).toHaveBeenCalled();
    await expect(args.onConfirm).not.toHaveBeenCalled();
  },
};

// Without a task there's no worktree that goes with it.
export const Thread: Story = {
  args: {
    pending: {
      uncommitted: [],
      unmergedCommits: [],
      threadsToCleanUp: ["t"],
    },
    error: "the thread is gone",
  },
  play: async () => {
    await expect(
      await screen.findByText(/This thread left something to clean up/),
    ).toBeInTheDocument();
    await expect(screen.queryByText(/worktree/)).toBeNull();
    await expect(screen.getByText("the thread is gone")).toBeInTheDocument();
  },
};
