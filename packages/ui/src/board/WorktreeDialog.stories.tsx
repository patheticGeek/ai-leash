import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen } from "storybook/test";
import WorktreeDialog from "./WorktreeDialog";

const meta = {
  title: "Board/WorktreeDialog",
  component: WorktreeDialog,
  args: {
    worktrees: [{ path: "/home/you/shop.worktrees/cart", branch: "fix/cart" }],
    error: null,
    isWorking: false,
    onPick: fn(),
    onClose: fn(),
  },
} satisfies Meta<typeof WorktreeDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Asked: Story = {
  play: async ({ args, userEvent }) => {
    await expect(
      await screen.findByText(/works in the worktree “cart”/),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Remove worktree" }),
    );
    await expect(args.onPick).toHaveBeenLastCalledWith(true, false);
    await userEvent.click(
      screen.getByRole("switch", { name: /^Do this every time/ }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Keep worktree" }),
    );
    await expect(args.onPick).toHaveBeenLastCalledWith(false, true);
    await userEvent.keyboard("{Escape}");
    await expect(args.onClose).toHaveBeenCalled();
  },
};

export const NoBranch: Story = {
  args: {
    worktrees: [{ path: "/home/you/shop.worktrees/look" }],
    error: "the connection was lost",
  },
  play: async () => {
    await expect(
      await screen.findByText(/no branch checked out/),
    ).toBeInTheDocument();
    await expect(
      screen.getByText("the connection was lost"),
    ).toBeInTheDocument();
  },
};

// Those of several tasks, in one question.
export const Several: Story = {
  args: {
    worktrees: [
      { path: "/home/you/shop.worktrees/cart", branch: "fix/cart" },
      { path: "/home/you/shop.worktrees/look" },
    ],
  },
  play: async ({ args, userEvent }) => {
    await expect(
      await screen.findByText(/in the worktrees “cart”, “look”/),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Keep worktrees" }),
    );
    await expect(args.onPick).toHaveBeenLastCalledWith(false, false);
  },
};
