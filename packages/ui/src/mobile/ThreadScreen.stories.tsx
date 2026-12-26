import type { PanelEntry } from "@ai-leash/core/transcript";
import type { SubAgent as Agent, Thread } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import { createStaticUiHost, UiHostProvider, useUiHost } from "../host";
import {
  attachment,
  running as runningEntries,
  thread as threadEntries,
} from "../thread/storyFixtures";
import {
  board,
  connection,
  loose,
  permission,
  phone,
  projects,
  question,
  threads,
} from "./storyFixtures";
import { ThreadScreen } from "./ThreadScreen";

const [tests, search, checkout] = threads;
const NOW_SECONDS = search.updatedAt + 95;

const auditor: Agent = {
  id: "auditor",
  ownerThreadId: checkout.id,
  description: "Audit the sign-up flow",
  state: "running",
  model: "opus",
  effort: "high",
  startedAt: NOW_SECONDS - 48,
};
const reviewer: Agent = {
  id: "reviewer",
  ownerThreadId: checkout.id,
  description: "Review the tests",
  state: "failed",
  model: "opus",
  startedAt: NOW_SECONDS - 900,
  finishedAt: NOW_SECONDS - 600,
};
const aside: Thread = {
  id: "aside",
  projectId: "studio",
  mainThreadId: checkout.id,
  state: "idle",
  title: "What does the guard do?",
  updatedAt: NOW_SECONDS - 7200,
};

const meta = {
  title: "Mobile/ThreadScreen",
  component: ThreadScreen,
  args: {
    connection,
    open: { kind: "thread", thread: tests },
    entries: threadEntries,
    historyLoaded: true,
    historyError: null,
    onReloadHistory: fn(),
    older: {
      hasMore: false,
      isLoading: false,
      error: null,
      onLoad: fn(),
    },
    runningSince: null,
    errors: [],
    onDismissError: fn(),
    rateLimit: null,
    lists: { projects, threads: [...threads, board, loose, aside] },
    subAgents: [],
    sideThreads: [],
    prompts: [],
    onAnswerPermission: fn(),
    onAnswerQuestion: fn(),
    isToolsOpen: false,
    onToolsOpenChange: fn(),
    onOpenThread: fn(),
    onOpenRelated: fn(),
    onBack: fn(),
    onRetry: fn(),
    onConnect: fn(),
  },
  decorators: [phone],
} satisfies Meta<typeof ThreadScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

// A finished thread: each turn's work is folded, as on the desktop, and there's
// no message box.
export const Reading: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Fix the flaky upload test")).toBeVisible();
    await expect(canvas.getByText("studio")).toBeVisible();
    await expect(canvas.getByText("Do that, and add a test.")).toBeVisible();
    const work = canvas.getAllByText(/^Worked for/)[0];
    await expect(canvas.queryByText("pnpm test auth")).toBeNull();
    await userEvent.click(work);
    await expect(await canvas.findByText("pnpm test auth")).toBeVisible();
    await expect(canvas.queryByRole("textbox")).toBeNull();
    await expect(canvas.getByText(/You can only read here/)).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Retry" })).toBeNull();

    await userEvent.click(canvas.getByRole("button", { name: "Tools" }));
    await expect(args.onToolsOpenChange).toHaveBeenCalledWith(true);
    await userEvent.click(canvas.getByRole("button", { name: "Back" }));
    await expect(args.onBack).toHaveBeenCalled();
  },
};

export const Running: Story = {
  args: {
    open: { kind: "thread", thread: checkout },
    entries: runningEntries,
    runningSince: (NOW_SECONDS - 95) * 1000,
    subAgents: [auditor, reviewer],
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("studio · Task 12")).toBeVisible();
    await expect(canvas.getByText(/Working for/)).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "1 sub-agent running" }),
    );
    await expect(args.onToolsOpenChange).toHaveBeenCalledWith(true);
  },
};

export const Tools: Story = {
  args: {
    open: { kind: "thread", thread: checkout },
    subAgents: [auditor, reviewer],
    sideThreads: [aside],
    isToolsOpen: true,
  },
  play: async ({ args, userEvent }) => {
    const sheet = within(await screen.findByRole("dialog", { name: "Tools" }));
    const rows = sheet.getAllByRole("option");
    await expect(rows.map((r) => r.dataset.rowLabel)).toEqual([
      "Audit the sign-up flow, Running",
      "Review the tests, Failed",
      "What does the guard do?",
    ]);
    await expect(within(rows[1]).getByText("10m")).toBeVisible();
    rows[0].focus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(args.onOpenRelated).toHaveBeenCalledWith("reviewer");
  },
};

export const NoTools: Story = {
  args: { isToolsOpen: true },
  play: async () => {
    await expect(await screen.findByText("Nothing here yet")).toBeVisible();
  },
};

// In the message box's place, with the transcript still above it.
export const Permission: Story = {
  args: {
    open: { kind: "thread", thread: checkout },
    entries: runningEntries,
    prompts: [permission],
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.queryByText(/You can only read here/)).toBeNull();
    await expect(canvas.getByText("Now run the whole suite.")).toBeVisible();
    const allow = canvas.getByRole("button", { name: "Allow once" });
    await waitFor(async () => {
      await userEvent.click(allow);
      await expect(args.onAnswerPermission).toHaveBeenCalledWith(
        "permission",
        true,
      );
    });
  },
};

export const Question: Story = {
  args: { open: { kind: "thread", thread: search }, prompts: [question] },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByText("Over the gallery"));
    const submit = canvas.getByRole("button", { name: "Submit" });
    await waitFor(async () => {
      await userEvent.click(submit);
      await expect(args.onAnswerQuestion).toHaveBeenCalledWith("question", {
        action: "accept",
        content: { place: "overlay" },
      });
    });
  },
};

export const KeptFromPhones: Story = {
  args: {
    open: { kind: "thread", thread: search },
    keptPrompt: "permission",
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("Answer this on your computer"),
    ).toBeVisible();
    await expect(canvas.getByText(/Its settings keep/)).toBeVisible();
  },
};

export const TooNewToShow: Story = {
  args: {
    open: { kind: "thread", thread: search },
    prompts: [
      { kind: "unknown", request: { id: "new", threadId: search.id } } as never,
    ],
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/too old to show it/)).toBeVisible();
  },
};

export const SubAgent: Story = {
  args: {
    open: { kind: "sub-agent", subAgent: auditor },
    entries: runningEntries,
    runningSince: auditor.startedAt * 1000,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Audit the sign-up flow")).toBeVisible();
    await expect(
      canvas.getByText("Sub-agent · Running · opus (high)"),
    ).toBeVisible();
    await expect(canvas.getByText(/Working for/)).toBeVisible();
  },
};

export const SideThread: Story = {
  args: { open: { kind: "thread", thread: aside } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("What does the guard do?")).toBeVisible();
    await expect(canvas.getByText("Side thread")).toBeVisible();
  },
};

const NAMES: PanelEntry[] = [
  {
    id: "names",
    kind: "text",
    role: "user",
    content: "Compare it with these.",
    threads: [search.id, "gone"],
    attachments: [attachment({ kind: "image", name: "before.png" })],
    time: NOW_SECONDS * 1000,
  },
];

// A thread it names opens; an image that stays on the computer is only named.
export const Mentions: Story = {
  args: { entries: NAMES },
  render: function OnThePhone(args) {
    const host = createStaticUiHost({ now: useUiHost().now, assetUrl: null });
    return (
      <UiHostProvider host={host}>
        <ThreadScreen {...args} />
      </UiHostProvider>
    );
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText(/^before\.png · /)).toBeVisible();
    await userEvent.click(canvas.getAllByText("Add search to the gallery")[0]);
    await expect(args.onOpenThread).toHaveBeenCalledWith(search.id);
  },
};

export const LostConnection: Story = {
  args: {
    connection: {
      phase: "retrying",
      hostName: "studio-laptop",
      detail: "It stopped answering",
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Can't reach studio-laptop")).toBeVisible();
    // What there was stays.
    await expect(canvas.getByText("Do that, and add a test.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Retry now" }));
    await expect(args.onRetry).toHaveBeenCalled();
  },
};

export const Loading: Story = {
  args: { entries: [], historyLoaded: false, open: null },
  play: async ({ canvas }) => {
    await expect(canvas.getByLabelText("Loading")).toBeVisible();
  },
};

export const LoadFailed: Story = {
  args: { entries: [], historyError: "studio-laptop took too long" },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onReloadHistory).toHaveBeenCalled();
  },
};

export const Empty: Story = {
  args: { entries: [] },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No messages yet")).toBeVisible();
  },
};

export const Failed: Story = {
  args: { errors: [{ id: "1", message: "The provider is overloaded" }] },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("The provider is overloaded")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Dismiss" }));
    await expect(args.onDismissError).toHaveBeenCalledWith("1");
  },
};

export const UsageLimit: Story = {
  args: {
    rateLimit: {
      message: "You've hit your 5-hour limit",
      resetsAt: NOW_SECONDS + 3600,
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Usage limit reached")).toBeVisible();
    await expect(canvas.getByText(/on your computer/)).toBeVisible();
  },
};
