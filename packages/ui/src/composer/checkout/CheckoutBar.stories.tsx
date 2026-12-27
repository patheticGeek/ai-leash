import type { GitBranch, GitWorktree } from "@ai-leash/core/types";
import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, waitFor } from "storybook/test";
import { branches, worktrees } from "../composerFixtures";
import CheckoutBar, { type CheckoutBarProps } from "./CheckoutBar";

// What an app does around the bar: drops what was deleted from the lists.
function Bar({ worktree, branch }: CheckoutBarProps) {
  const [trees, setTrees] = useState<GitWorktree[]>(worktree.worktrees);
  const [heads, setHeads] = useState<GitBranch[]>(branch.branches);
  return (
    <CheckoutBar
      worktree={{
        ...worktree,
        worktrees: trees,
        onDelete: async (path, isForced) => {
          await worktree.onDelete(path, isForced);
          setTrees((all) => all.filter((w) => w.path !== path));
        },
      }}
      branch={{
        ...branch,
        branches: heads,
        onDelete: async (name, isForced) => {
          await branch.onDelete(name, isForced);
          setHeads((all) => all.filter((b) => b.name !== name));
        },
      }}
    />
  );
}

const meta = {
  title: "Composer/CheckoutBar",
  component: CheckoutBar,
  render: (args) => <Bar {...args} />,
  args: {
    worktree: {
      worktrees,
      activePath: "/repo",
      projectRoot: "/repo",
      branches,
      isEditable: true,
      onOpen: fn(),
      onSelect: fn(),
      onCreate: fn(),
      onDelete: fn(async () => {}),
      onQuickCreate: fn(async () => {}),
      suggestBranchName: () => "brave-otter",
    },
    branch: {
      branch: "main",
      branches,
      onOpen: fn(),
      onSelect: fn(async () => {}),
      onCreate: fn(async () => {}),
      onDelete: fn(async () => {}),
    },
  },
  decorators: [
    (Story) => (
      <VStack width={560} paddingBlock={10}>
        <Story />
      </VStack>
    ),
  ],
} satisfies Meta<typeof CheckoutBar>;

export default meta;
type Story = StoryObj<typeof meta>;

// The search box has focus: ↓ goes into the list, ↑ on its first row comes
// back, Enter picks. The list is one tab stop.
export const PickBranch: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const option = (name: RegExp) => canvas.getByRole("option", { name });
    await userEvent.click(canvas.getByRole("button", { name: "Branch: main" }));
    await expect(args.branch.onOpen).toHaveBeenCalled();
    const search = await canvas.findByRole("textbox", {
      name: "Search branches...",
    });
    await waitFor(() => expect(search).toHaveFocus());
    await expect(option(/main/)).toHaveAttribute("aria-selected", "true");
    await userEvent.tab();
    await expect(option(/main/)).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    await expect(search).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(option(/fix\/login/)).toHaveFocus();
    await expect(option(/fix\/login/)).not.toHaveAttribute("aria-selected");
    await userEvent.tab();
    await expect(
      canvas.getByRole("button", { name: "New branch…" }),
    ).toHaveFocus();
    await userEvent.tab({ shift: true });
    await userEvent.tab({ shift: true });
    await userEvent.type(search, "comp{Enter}");
    await expect(args.branch.onSelect).toHaveBeenCalledWith("ui/composer");
  },
};

// Delete asks in the row's place: Cancel gives focus back to the row, git's
// refusal offers to force it, and once it's gone the next row has focus.
export const DeleteWorktree: Story = {
  args: {
    worktree: {
      ...meta.args.worktree,
      onDelete: fn(async (_path: string, isForced: boolean) => {
        if (!isForced) throw "It has changes.";
      }),
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    const option = (name: RegExp) => canvas.getByRole("option", { name });
    await userEvent.click(
      canvas.getByRole("button", { name: "Worktree: primary" }),
    );
    await waitFor(() =>
      expect(
        canvas.getByRole("textbox", { name: "Search worktrees..." }),
      ).toHaveFocus(),
    );
    await userEvent.keyboard("{ArrowDown}");
    await expect(option(/fix-login/)).toHaveFocus();
    await userEvent.keyboard("{Delete}");
    const cancel = await canvas.findByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(option(/fix-login/)).toHaveFocus());

    await userEvent.keyboard("{Delete}");
    await userEvent.click(
      await canvas.findByRole("button", { name: "Delete" }),
    );
    await userEvent.click(
      await canvas.findByRole("button", { name: "Force delete" }),
    );
    await expect(args.worktree.onDelete).toHaveBeenLastCalledWith(
      "/repo.worktrees/fix-login",
      true,
    );
    await waitFor(() => expect(option(/spike/)).toHaveFocus());
    await expect(canvas.queryByText("fix-login")).toBeNull();
  },
};

// A new worktree starts with a generated branch name, so Create just works.
export const CreateWorktree: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Worktree: primary" }),
    );
    await userEvent.click(
      await canvas.findByRole("button", { name: "New worktree…" }),
    );
    await expect(
      await canvas.findByRole("textbox", { name: "New branch name" }),
    ).toHaveValue("brave-otter");
    await userEvent.click(
      canvas.getByRole("button", { name: "Use this worktree" }),
    );
    await expect(args.worktree.onCreate).toHaveBeenCalledWith(
      "brave-otter",
      "main",
    );
  },
};

// Once the thread has started its worktree is fixed; the branch isn't.
export const Started: Story = {
  args: { worktree: { ...meta.args.worktree, isEditable: false } },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("button", { name: "Worktree: primary" }),
    ).toHaveAttribute("aria-disabled", "true");
    await expect(
      canvas.queryByRole("button", { name: "New worktree" }),
    ).toBeNull();
  },
};

// Only made once the thread starts: it's chosen, its branch is what it's made
// from and stays that, and picking another worktree lets go of it.
export const NewWorktreeToBeMade: Story = {
  args: {
    worktree: {
      ...meta.args.worktree,
      newWorktree: { branch: "brave-otter", base: "fix/login" },
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByRole("button", { name: "Branch: fix/login" }),
    ).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(
      canvas.getByRole("button", { name: "Worktree: New worktree" }),
    );
    const chosen = await canvas.findByRole("option", { name: /New worktree/ });
    await expect(chosen).toHaveAttribute("aria-selected", "true");
    await userEvent.click(
      canvas.getByRole("button", { name: "New worktree…" }),
    );
    const name = await canvas.findByRole("textbox", { name: /branch name/ });
    await expect(name).toHaveValue("brave-otter");
    await userEvent.clear(name);
    await userEvent.type(name, "fix/login");
    await expect(
      canvas.getByText("There's a branch with that name."),
    ).toBeVisible();
    await userEvent.clear(name);
    await userEvent.type(name, "dark-mode");
    await userEvent.click(
      canvas.getByRole("button", { name: "Use this worktree" }),
    );
    await expect(args.worktree.onCreate).toHaveBeenCalledWith(
      "dark-mode",
      "fix/login",
    );
  },
};
