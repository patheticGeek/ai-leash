import type { GitBranch, GitWorktree } from "@ai-leash/core/types";
import { fixedWorktree } from "@ai-leash/core/workspace";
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
      fixed: null,
      isStarted: false,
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

// A started thread moves as soon as one is picked. What the host refuses shows
// in the list, which stays open.
export const Started: Story = {
  args: {
    worktree: {
      ...meta.args.worktree,
      isStarted: true,
      onSelect: fn(async (path: string) => {
        if (path.endsWith("spike"))
          throw "The folder of that worktree is gone.";
      }),
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Worktree: primary" }),
    );
    const search = await canvas.findByRole("textbox", {
      name: "Search worktrees...",
    });
    await waitFor(() => expect(search).toHaveFocus());
    await userEvent.type(search, "spike{Enter}");
    await expect(
      await canvas.findByText("The folder of that worktree is gone."),
    ).toBeVisible();
    await userEvent.clear(search);
    await userEvent.type(search, "fix-login{Enter}");
    await expect(args.worktree.onSelect).toHaveBeenLastCalledWith(
      "/repo.worktrees/fix-login",
      false,
    );
    await waitFor(() =>
      expect(
        canvas.queryByRole("textbox", { name: "Search worktrees..." }),
      ).toBeNull(),
    );
  },
};

// Its new worktree is made at once. Git's reason shows on the name.
export const StartedNewWorktree: Story = {
  args: {
    worktree: {
      ...meta.args.worktree,
      isStarted: true,
      onCreate: fn(async (branch: string) => {
        if (branch === "brave-otter") throw "That folder already exists.";
      }),
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Worktree: primary" }),
    );
    await userEvent.click(
      await canvas.findByRole("button", { name: "New worktree…" }),
    );
    await userEvent.click(
      await canvas.findByRole("button", { name: "Create" }),
    );
    // It fades in.
    await waitFor(() =>
      expect(canvas.getByText("That folder already exists.")).toBeVisible(),
    );
    const name = canvas.getByRole("textbox", { name: /branch name/ });
    await userEvent.clear(name);
    await userEvent.type(name, "dark-mode{Enter}");
    await expect(args.worktree.onCreate).toHaveBeenLastCalledWith(
      "dark-mode",
      "main",
    );
    await waitFor(() =>
      expect(canvas.queryByRole("textbox", { name: /branch name/ })).toBeNull(),
    );
  },
};

// Not while the agent is at work: both buttons say why. The branch can.
export const Running: Story = {
  args: {
    worktree: {
      ...meta.args.worktree,
      activePath: "/repo.worktrees/fix-login",
      isStarted: true,
      fixed: fixedWorktree({}, true),
    },
    branch: { ...meta.args.branch, branch: "fix/login" },
  },
  play: async ({ args, canvas, userEvent }) => {
    const worktree = canvas.getByRole("button", {
      name: "Worktree: fix-login",
    });
    const quick = canvas.getByRole("button", { name: "New worktree" });
    for (const button of [worktree, quick]) {
      await expect(button).toHaveAttribute("aria-disabled", "true");
      await userEvent.click(button);
    }
    await expect(args.worktree.onOpen).not.toHaveBeenCalled();
    await expect(args.worktree.onQuickCreate).not.toHaveBeenCalled();
    await expect(
      canvas.getByRole("button", { name: "Branch: fix/login" }),
    ).not.toHaveAttribute("aria-disabled", "true");
  },
};

// The project thread always works in the main checkout, whose branch can be
// switched.
export const ProjectThread: Story = {
  args: {
    worktree: {
      ...meta.args.worktree,
      isStarted: true,
      fixed: fixedWorktree({ isBoard: true }, false),
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByRole("button", { name: "Worktree: primary" }),
    ).toHaveAttribute("aria-disabled", "true");
    await expect(
      canvas.queryByRole("button", { name: "New worktree" }),
    ).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Branch: main" }));
    await expect(args.branch.onOpen).toHaveBeenCalled();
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
