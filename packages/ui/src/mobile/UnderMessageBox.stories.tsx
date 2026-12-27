import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { phone } from "./storyFixtures";
import { UnderMessageBox } from "./UnderMessageBox";

const worksIn = {
  name: "task-12",
  branch: "task/12-speed-up-the-checkout-page",
  onOpen: fn(),
  onOpenBranch: fn(),
};

const meta = {
  title: "Mobile/UnderMessageBox",
  component: UnderMessageBox,
  args: { worksIn },
  decorators: [phone],
} satisfies Meta<typeof UnderMessageBox>;

export default meta;
type Story = StoryObj<typeof meta>;

// The worktree on the left, the branch on the right, each its own button.
export const InAWorktree: Story = {
  play: async ({ canvas, userEvent }) => {
    const [worktree, branch] = canvas.getAllByRole("button");
    await expect(worktree).toHaveAccessibleName("Worktree: task-12");
    await expect(branch).toHaveAccessibleName(
      "Branch: task/12-speed-up-the-checkout-page",
    );
    await userEvent.tab();
    await expect(worktree).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(worksIn.onOpen).toHaveBeenCalled();
    await userEvent.click(branch);
    await expect(worksIn.onOpenBranch).toHaveBeenCalled();
  },
};

export const MainCheckout: Story = {
  args: { worksIn: { ...worksIn, name: "primary", branch: "main" } },
  play: async ({ canvas }) => {
    await expect(canvas.getAllByRole("button")).toHaveLength(2);
    await expect(canvas.getByText("primary")).toBeVisible();
    await expect(canvas.getByText("main")).toBeVisible();
  },
};

// A new worktree in one tap, as on the desktop, where the worktree can be changed.
// With no branch checked out the line says so.
export const QuickNewWorktree: Story = {
  args: {
    worksIn: { ...worksIn, name: "old", branch: undefined, onQuickNew: fn() },
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByRole("button", { name: "Branch: detached" }),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "New worktree" }));
    await expect(args.worksIn?.onQuickNew).toHaveBeenCalled();
  },
};

// A thread stays in its worktree; its branch can still be switched.
export const InAThread: Story = {
  args: { worksIn: { ...worksIn, onOpen: undefined } },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("group", { name: "Worktree: task-12" }),
    ).toBeVisible();
    await expect(canvas.getAllByRole("button")).toHaveLength(1);
  },
};

// A phone that may only read has no message box: it's only told.
export const ReadOnly: Story = {
  args: { worksIn: { ...worksIn, onOpen: undefined, onOpenBranch: undefined } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("task-12")).toBeVisible();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};

// It's made once the thread starts.
export const NewWorktree: Story = {
  args: {
    worksIn: {
      ...worksIn,
      name: "New worktree",
      branch: "brave-otter",
      isNew: true,
    },
    isDisabled: true,
  },
  play: async ({ canvas, userEvent }) => {
    const button = canvas.getByRole("button", {
      name: "Worktree: New worktree",
    });
    await expect(button).toHaveAttribute("aria-disabled", "true");
    worksIn.onOpen.mockClear();
    await userEvent.click(button);
    await expect(worksIn.onOpen).not.toHaveBeenCalled();
  },
};

export const WithoutGit: Story = {
  args: { worksIn: null },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};
