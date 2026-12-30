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

// The worktree that was made for a thread without a task.
export const ThreadLosesWork: Story = {
  args: {
    pending: { uncommitted: ["?? notes.md"], unmergedCommits: [] },
    onCleanUp: undefined,
  },
  play: async ({ args, userEvent }) => {
    await expect(
      await screen.findByText("Mark as done with uncommitted changes?"),
    ).toBeInTheDocument();
    await expect(
      screen.getByText(/This thread's worktree has 1 uncommitted file/),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Remove worktree" }),
    );
    await expect(args.onConfirm).toHaveBeenCalled();
  },
};

// Without a task, and nothing is lost.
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
