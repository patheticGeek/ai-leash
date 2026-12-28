import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import { messagePlaceholder } from "../testing";
import { attachment } from "../thread/storyFixtures";
import type { CheckoutPick, ProjectCheckouts } from "./checkoutPick";
import { NewThreadScreen, type NewThreadWriting } from "./NewThreadScreen";
import {
  connection,
  models,
  options,
  phone,
  projects,
  quotas,
  rowOf,
  useSheets,
} from "./storyFixtures";

const checkouts: ProjectCheckouts = {
  branch: "main",
  changedFileCount: 2,
  worktrees: [
    {
      path: "/code/studio.worktrees/task-12",
      branch: "task/12-speed-up-checkout",
    },
    { path: "/code/studio.worktrees/old" },
  ],
  branches: ["main", "task/12-speed-up-checkout", "new-gallery"],
};

const writing: NewThreadWriting = {
  value: "",
  onChange: fn(),
  onSend: fn(),
  attachments: [],
  uploads: [],
  onCancelUpload: fn(),
  onRemoveAttachment: fn(),
  onMentionQuery: fn(),
  mentions: { files: [], threads: [], terminals: [] },
  error: null,
  onDismissError: fn(),
  options,
  onPick: fn(),
  models,
  modelsError: null,
  onReloadModels: fn(),
  onTakePhoto: fn(),
  onPickPhotos: fn(),
  onPickFiles: fn(),
  isStarting: false,
};

const meta = {
  title: "Mobile/NewThreadScreen",
  component: NewThreadScreen,
  args: {
    connection,
    projects: projects.map((p) => ({
      ...p,
      rootPath: `/home/demo/code/${p.name}`,
    })),
    projectId: "studio",
    onProjectChange: fn(),
    checkouts,
    checkout: { kind: "main" },
    onCheckoutChange: fn(),
    onManageCheckouts: fn(),
    onSwitchBranch: fn(async () => {}),
    suggestBranch: () => "brave-otter",
    startsWith: {
      agentsMd: ["AGENTS.md"],
      hasProjectMemory: true,
      skillCount: 1,
      actionCount: 3,
    },
    hint: {
      text: "Want to see it before it's built? Ask for a mockup and it runs right here in the thread.",
      link: { label: "Try a mockup", onFollow: fn() },
    },
    writing,
    quotas,
    sheet: null,
    onSheetChange: fn(),
    onBack: fn(),
    onRetry: fn(),
    onConnect: fn(),
  },
  decorators: [phone],
  render: Held,
} satisfies Meta<typeof NewThreadScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

// The app keeps the text, what's picked and which sheet is open.
function Held(args: Parameters<typeof NewThreadScreen>[0]) {
  const [value, setValue] = useState(args.writing?.value ?? "");
  const [projectId, setProjectId] = useState(args.projectId);
  const [checkout, setCheckout] = useState<CheckoutPick>(args.checkout);
  const [sheet, setSheet] = useSheets(args.sheet, args.onSheetChange);
  return (
    <NewThreadScreen
      {...args}
      projectId={projectId}
      onProjectChange={(id) => {
        setProjectId(id);
        args.onProjectChange(id);
      }}
      checkout={checkout}
      onCheckoutChange={(next) => {
        setCheckout(next);
        args.onCheckoutChange(next);
      }}
      writing={args.writing && { ...args.writing, value, onChange: setValue }}
      sheet={sheet}
      onSheetChange={setSheet}
    />
  );
}

const sheetOf = async (name: string) =>
  within(await screen.findByRole("dialog", { name }));

// The message comes first: the box is ready, and all else is picked.
export const Ready: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const box = canvas.getByRole("textbox", { name: "Message" });
    await expect(box).toHaveFocus();
    await expect(messagePlaceholder(box)).toBe(
      "Describe the work, @ for files/threads/browser/terminal, / for commands, ! for shell",
    );
    await expect(
      canvas.getByRole("button", {
        name: "Opus · High. Message options",
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Worktree: primary" }),
    ).toBeVisible();
    for (const item of ["AGENTS.md", "Project memory", "1 skill", "3 actions"])
      await expect(canvas.getByText(item)).toBeVisible();
    await userEvent.click(canvas.getByText("Try a mockup"));
    await expect(args.hint?.link?.onFollow).toHaveBeenCalled();
    const send = canvas.getByRole("button", { name: /^Send/ });
    await expect(send).toHaveAttribute("aria-disabled", "true");
    await userEvent.type(box, "Fix the gallery");
    await userEvent.click(send);
    await expect(writing.onSend).toHaveBeenCalledTimes(1);
  },
};

export const PickingAProject: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(rowOf(canvas, "Project: studio"));
    const sheet = await sheetOf("Project");
    // Only those there are, the last one used first.
    await expect(
      sheet.getAllByRole("option").map((row) => row.dataset.rowLabel),
    ).toEqual(["No project", "blog", "studio"]);
    await expect(sheet.getByText("Recent projects")).toBeVisible();
    await expect(sheet.getByText("/home/demo/code/blog")).toBeVisible();
    await userEvent.click(sheet.getByText("blog"));
    await expect(args.onProjectChange).toHaveBeenCalledWith("blog");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await expect(rowOf(canvas, "Project: blog")).toBeVisible();
  },
};

// It's only named here: it's made once the thread starts.
export const InANewWorktree: Story = {
  args: { sheet: "checkout" },
  play: async ({ args, canvas, userEvent }) => {
    const sheet = await sheetOf("Worktrees");
    await expect(sheet.getByText("main · 2 uncommitted changes")).toBeVisible();
    // A page of its own.
    await userEvent.click(sheet.getByText("New worktree…"));
    const form = await sheetOf("New worktree");
    const name = form.getByRole("textbox", { name: "New branch name" });
    await expect(name).toHaveValue("brave-otter");
    await userEvent.clear(name);
    await userEvent.type(name, "new-gallery");
    await expect(
      await form.findByText("There's a branch with that name."),
    ).toBeVisible();
    // That one is checked out nowhere, so it can be used as it is.
    await userEvent.click(form.getByText("Use an existing branch"));
    await userEvent.click(
      (await sheetOf("Existing branch")).getByRole("option", {
        name: "new-gallery",
      }),
    );
    // Nothing is picked before it's all filled in.
    await expect(args.onCheckoutChange).not.toHaveBeenCalled();
    await userEvent.click(
      (await sheetOf("New worktree")).getByRole("button", {
        name: "Use this worktree",
      }),
    );
    await expect(args.onCheckoutChange).toHaveBeenLastCalledWith({
      kind: "new",
      branch: "new-gallery",
      base: null,
    });
    await expect(
      canvas.getByRole("button", {
        name: "Worktree: New worktree",
      }),
    ).toBeVisible();
    // It checks that one out, and nothing is switched before it's there.
    await expect(
      canvas.getByRole("button", { name: "Branch: new-gallery" }),
    ).toHaveAttribute("aria-disabled", "true");
  },
};

export const InAnExistingWorktree: Story = {
  args: { sheet: "checkout" },
  play: async ({ args, canvas, userEvent }) => {
    const sheet = await sheetOf("Worktrees");
    await userEvent.click(
      sheet.getByRole("option", { name: "Branches and worktrees" }),
    );
    await expect(args.onManageCheckouts).toHaveBeenCalled();
    await userEvent.click(sheet.getByText("task-12"));
    await expect(args.onCheckoutChange).toHaveBeenCalledWith({
      kind: "worktree",
      path: "/code/studio.worktrees/task-12",
    });
    await expect(
      canvas.getByRole("button", {
        name: "Worktree: task-12",
      }),
    ).toBeVisible();
  },
};

// What's checked out where it is to work: another branch, or a new one.
export const SwitchingTheBranch: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Branch: main" }));
    const sheet = await sheetOf("Branches");
    await expect(
      sheet.getAllByRole("option").map((row) => row.dataset.rowLabel),
    ).toEqual([...checkouts.branches, "New branch…", "Branches and worktrees"]);
    // Git has one checked out in one place only.
    await expect(sheet.getByText("Checked out in task-12")).toBeVisible();
    await userEvent.click(sheet.getByText("New branch…"));
    const form = await sheetOf("New branch");
    await userEvent.type(
      form.getByRole("textbox", { name: "New branch name" }),
      "dark-mode",
    );
    await userEvent.click(rowOf(form, "Base branch: main"));
    await userEvent.click(
      (await sheetOf("Base branch")).getByRole("option", {
        name: "new-gallery",
      }),
    );
    await userEvent.click(
      (await sheetOf("New branch")).getByRole("button", { name: "Create" }),
    );
    await expect(args.onSwitchBranch).toHaveBeenLastCalledWith(
      "dark-mode",
      "new-gallery",
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
};

// It stays open and says why.
export const BranchNotSwitched: Story = {
  args: {
    sheet: "branches",
    onSwitchBranch: fn(async () => {
      throw new Error("Your local changes would be overwritten.");
    }),
  },
  play: async ({ args, userEvent }) => {
    const sheet = await sheetOf("Branches");
    await userEvent.click(sheet.getByText("new-gallery"));
    await expect(args.onSwitchBranch).toHaveBeenCalledWith("new-gallery", null);
    await expect(
      await sheet.findByText("Couldn't switch branch"),
    ).toBeVisible();
    await expect(
      sheet.getByText("Your local changes would be overwritten."),
    ).toBeVisible();
  },
};

// The button next to the worktree has it all picked at once.
export const QuickNewWorktree: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "New worktree" }));
    await expect(args.onCheckoutChange).toHaveBeenCalledWith({
      kind: "new",
      branch: "brave-otter",
      base: "main",
    });
    // The branch it's made from, which stays that.
    await expect(
      canvas.getByRole("button", { name: "Branch: main" }),
    ).toHaveAttribute("aria-disabled", "true");
    // Its own is named where the worktree is.
    await userEvent.click(
      canvas.getByRole("button", { name: "Worktree: New worktree" }),
    );
    await userEvent.click(
      (await sheetOf("Worktrees")).getByText("New worktree…"),
    );
    const form = await sheetOf("New worktree");
    await expect(
      form.getByRole("textbox", { name: "New branch name" }),
    ).toHaveValue("brave-otter");
  },
};

// Nothing to pick a checkout of. An agent that's a program of its own reads its
// own instructions.
export const NoProject: Story = {
  args: {
    projectId: null,
    checkouts: null,
    startsWith: {
      agentsMd: [],
      hasGlobalMemory: true,
      skillCount: 0,
      actionCount: 0,
    },
    writing: {
      ...writing,
      options: { ...options, agent: { ...options.agent, isExternal: true } },
    },
  },
  play: async ({ canvas }) => {
    await expect(rowOf(canvas, "Project: No project")).toBeVisible();
    await expect(canvas.queryByRole("group", { name: "Checkout" })).toBeNull();
    await expect(canvas.queryByText("Global memory")).toBeNull();
    await expect(
      canvas.getByText("No Actions or skills in this project yet"),
    ).toBeVisible();
  },
};

export const PickingAModel: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", {
        name: "Opus · High. Message options",
      }),
    );
    const sheet = await sheetOf("Message options");
    // No context yet, but limits there are.
    await userEvent.click(rowOf(sheet, "Limits"));
    const limits = await sheetOf("Limits");
    await expect(limits.getByText(/7 days/)).toBeVisible();
    await userEvent.click(limits.getByRole("button", { name: "Back" }));
    await userEvent.click(rowOf(sheet, "Permission: Auto-review"));
    await userEvent.click(
      (await sheetOf("Permission")).getByText("Full access"),
    );
    await expect(writing.onPick).toHaveBeenCalledWith({
      permission: "full_access",
    });
    // Picking went back.
    await userEvent.click(
      rowOf(await sheetOf("Message options"), "Model: Opus · Claude Code"),
    );
    await expect(args.onSheetChange).toHaveBeenLastCalledWith("models");
    const list = await sheetOf("Model");
    await userEvent.click(list.getByText("Sonnet"));
    await expect(writing.onPick).toHaveBeenLastCalledWith({
      agent: "claude",
      model: "sonnet",
    });
  },
};

export const Starting: Story = {
  args: {
    checkout: { kind: "new", branch: "brave-otter", base: "main" },
    writing: {
      ...writing,
      value: "Fix the gallery",
      attachments: [attachment({ kind: "image" })],
      isStarting: true,
    },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("Making the worktree and starting the thread…"),
    ).toBeVisible();
    await expect(canvas.getByRole("button", { name: /^Send/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  },
};

export const Failed: Story = {
  args: {
    writing: {
      ...writing,
      value: "Fix the gallery",
      error: "A branch named 'brave-otter' already exists.",
    },
  },
  play: async ({ canvas, userEvent }) => {
    // On one line by the box, and all of it in a sheet.
    await userEvent.click(
      canvas.getByRole("button", { name: /already exists/ }),
    );
    const sheet = await sheetOf("Error");
    await expect(sheet.getByText(/already exists/)).toBeVisible();
    await userEvent.click(sheet.getByRole("button", { name: "Dismiss" }));
    await expect(writing.onDismissError).toHaveBeenCalled();
  },
};

export const ReadOnly: Story = {
  args: {
    writing: null,
    checkouts: null,
    startsWith: null,
    cannotWrite:
      "This phone can only read. Give it Read & write on studio-laptop, in Settings > Connectivity.",
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("button", { name: /^This phone can only read/ }),
    ).toBeVisible();
    await expect(canvas.queryByRole("textbox")).toBeNull();
    await expect(rowOf(canvas, "Project: studio")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  },
};

export const LostConnection: Story = {
  args: { connection: { phase: "retrying", hostName: "studio-laptop" } },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Retry now" }));
    await expect(args.onRetry).toHaveBeenCalled();
  },
};
