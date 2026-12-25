import type { ProjectCheckouts } from "@ai-leash/core/host";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import { attachment } from "../thread/storyFixtures";
import type { CheckoutPick } from "./checkoutPick";
import { NewThreadScreen, type NewThreadWriting } from "./NewThreadScreen";
import {
  connection,
  models,
  options,
  phone,
  projects,
  quotas,
} from "./storyFixtures";

const checkouts: ProjectCheckouts = {
  branch: "main",
  changedFiles: 2,
  worktrees: [
    {
      path: "/code/studio.worktrees/task-12",
      branch: "task/12-speed-up-checkout",
    },
    { path: "/code/studio.worktrees/old", branch: null },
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
  mentions: { files: [], threads: [] },
  error: null,
  onDismissError: fn(),
  isHelpOpen: false,
  onCloseHelp: fn(),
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
    projects: projects.map((p) => ({ ...p, path: `~/code/${p.name}` })),
    projectId: "studio",
    onProjectChange: fn(),
    checkouts,
    checkout: { kind: "main" },
    onCheckoutChange: fn(),
    onManageCheckouts: fn(),
    suggestBranch: () => "brave-otter",
    startsWith: {
      agentsMd: ["AGENTS.md"],
      globalMemory: false,
      projectMemory: true,
      skills: 1,
      actions: 3,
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
  const [sheet, setSheet] = useState(args.sheet);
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
      onSheetChange={(next) => {
        setSheet(next);
        args.onSheetChange(next);
      }}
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
    await expect(box).toHaveAttribute("placeholder", "Describe the work");
    await expect(
      canvas.getByRole("button", { name: "Opus · High · Auto-review" }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Main checkout · main" }),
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
    await userEvent.click(
      canvas.getByRole("button", { name: "Project: studio" }),
    );
    const sheet = await sheetOf("Project");
    // Only those there are, the last one used first.
    const recent = within(
      sheet.getByRole("listbox", { name: "Recent projects" }),
    );
    await expect(
      recent.getAllByRole("option").map((row) => row.dataset.rowLabel),
    ).toEqual(["blog", "studio"]);
    await expect(recent.getByText("~/code/blog")).toBeVisible();
    await expect(sheet.queryByText(/Add project/)).toBeNull();
    await userEvent.click(recent.getByText("blog"));
    await expect(args.onProjectChange).toHaveBeenCalledWith("blog");
    await waitFor(() => expect(args.onSheetChange).toHaveBeenCalledWith(null));
    await expect(
      canvas.getByRole("button", { name: "Project: blog" }),
    ).toBeVisible();
  },
};

// It's only named here: it's made once the thread starts.
export const InANewWorktree: Story = {
  args: { sheet: "checkout" },
  play: async ({ args, canvas, userEvent }) => {
    const sheet = await sheetOf("Where it works");
    await expect(sheet.getByText("main · 2 uncommitted changes")).toBeVisible();
    await userEvent.click(sheet.getByText("New worktree"));
    await expect(args.onCheckoutChange).toHaveBeenLastCalledWith({
      kind: "new",
      branch: "brave-otter",
      base: "main",
    });
    const name = sheet.getByRole("textbox", { name: "New branch name" });
    await userEvent.clear(name);
    await userEvent.type(name, "new-gallery");
    await expect(
      await sheet.findByText("There's a branch with that name."),
    ).toBeVisible();
    // That one is checked out nowhere, so it can be used as it is.
    await userEvent.click(sheet.getByText("Existing branch"));
    await expect(args.onCheckoutChange).toHaveBeenLastCalledWith({
      kind: "new",
      branch: "new-gallery",
      base: null,
    });
    await userEvent.click(sheet.getByRole("button", { name: "Done" }));
    await expect(
      await canvas.findByRole("button", { name: "New worktree · new-gallery" }),
    ).toBeVisible();
  },
};

export const InAnExistingWorktree: Story = {
  args: { sheet: "checkout" },
  play: async ({ args, canvas, userEvent }) => {
    const sheet = await sheetOf("Where it works");
    await userEvent.click(
      sheet.getByRole("button", { name: "Branches and worktrees" }),
    );
    await expect(args.onManageCheckouts).toHaveBeenCalled();
    await userEvent.click(sheet.getByText("task-12"));
    await expect(args.onCheckoutChange).toHaveBeenCalledWith({
      kind: "worktree",
      path: "/code/studio.worktrees/task-12",
    });
    await expect(
      await canvas.findByRole("button", {
        name: "task-12 · task/12-speed-up-checkout",
      }),
    ).toBeVisible();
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
      globalMemory: true,
      projectMemory: false,
      skills: 0,
      actions: 0,
    },
    writing: { ...writing, options: { ...options, isExternal: true } },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("button", { name: "Project: No project" }),
    ).toBeVisible();
    await expect(canvas.queryByText(/Main checkout/)).toBeNull();
    await expect(canvas.queryByText("Global memory")).toBeNull();
    await expect(
      canvas.getByText("No Actions or skills in this project yet"),
    ).toBeVisible();
  },
};

export const PickingAModel: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Opus · High · Auto-review" }),
    );
    const sheet = await sheetOf("Message options");
    await expect(sheet.getByText("7 days")).toBeVisible();
    await userEvent.click(sheet.getByText("Full access"));
    await expect(writing.onPick).toHaveBeenCalledWith({
      permission: "full_access",
    });
    await userEvent.click(sheet.getByText("Opus"));
    await expect(args.onSheetChange).toHaveBeenLastCalledWith("models");
    const list = await sheetOf("Models");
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
      attachments: [attachment({ kind: "image", isRemote: true })],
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
    await expect(canvas.getByText(/already exists/)).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Dismiss" }));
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
    await expect(canvas.getByText(/can only read/)).toBeVisible();
    await expect(canvas.queryByRole("textbox")).toBeNull();
    await expect(
      canvas.getByRole("button", { name: "Project: studio" }),
    ).toHaveAttribute("aria-disabled", "true");
  },
};

export const LostConnection: Story = {
  args: { connection: { phase: "retrying", hostName: "studio-laptop" } },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Retry now" }));
    await expect(args.onRetry).toHaveBeenCalled();
  },
};
