import { fileChip, formatClockTime, formatDateTime } from "@ai-leash/core/text";
import {
  NO_PLANS,
  type PanelEntry,
  type ThreadPlans,
} from "@ai-leash/core/transcript";
import type {
  SubAgent as Agent,
  BackgroundTerminal,
  Thread,
} from "@ai-leash/core/types";
import { fixedWorktree } from "@ai-leash/core/workspace";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import { createStaticUiHost, UiHostProvider, useUiHost } from "../host";
import { messagePlaceholder, messageText, writeMessage } from "../testing";
import {
  attachment,
  running as runningEntries,
  thread as threadEntries,
} from "../thread/storyFixtures";
import {
  actions,
  board,
  comments,
  connection,
  diff,
  loose,
  models,
  options,
  permission,
  phone,
  planApproval,
  projects,
  question,
  queue,
  quotas,
  rowOf,
  threads,
  useSheets,
} from "./storyFixtures";
import { ThreadScreen, type ThreadWriting } from "./ThreadScreen";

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
  worktree: { path: "/code.worktrees/tests", branch: "test/sign-up" },
};
// Named by its agent, or else by its command.
const terminals: BackgroundTerminal[] = [
  {
    id: "own",
    threadId: "checkout",
    command: "pnpm storybook",
    cwd: "/code/studio",
    status: "running",
    startedAt: NOW_SECONDS - 240,
  },
  {
    id: "server",
    threadId: "auditor",
    command: "pnpm dev",
    title: "Dev server",
    cwd: "/code/studio",
    status: "running",
    startedAt: NOW_SECONDS - 30,
  },
  {
    id: "watcher",
    threadId: "reviewer",
    command: "pnpm test --watch",
    title: "Tests",
    cwd: "/code/studio",
    status: "running",
    startedAt: NOW_SECONDS - 720,
  },
];
const aside: Thread = {
  id: "aside",
  projectId: "studio",
  mainThreadId: checkout.id,
  state: "idle",
  title: "What does the guard do?",
  updatedAt: NOW_SECONDS - 7200,
};

const READ_ONLY =
  "This phone can only read. Give it Read & write on studio-laptop, in Settings > Connectivity.";

const writing: ThreadWriting = {
  value: "",
  onChange: fn(),
  onWrite: fn(),
  onSend: fn(),
  onStop: fn(),
  options,
  attachments: [],
  uploads: [],
  onCancelUpload: fn(),
  onRemoveAttachment: fn(),
  queue: [],
  onSendQueuedNow: fn(),
  onRemoveQueued: fn(),
  onEdit: fn(),
  onMove: fn(),
  onMentionQuery: fn(),
  mentions: { files: [], threads: [], terminals: [] },
  onPick: fn(),
  models,
  modelsError: null,
  onReloadModels: fn(),
  onTakePhoto: fn(),
  onPickPhotos: fn(),
  onPickFiles: fn(),
  onSendChoice: fn(),
  onRetry: fn(),
  noVisionModel: null,
  onNewSession: fn(),
};

const limitActions = {
  onArmAutoResume: fn(),
  onAlreadyReset: fn(),
  onDismiss: fn(),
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
    isSending: false,
    runningSince: null,
    plans: NO_PLANS,
    errors: [],
    onDismissError: fn(),
    sessionLost: null,
    isHistoryHidden: false,
    onDismissHistory: fn(),
    rateLimit: null,
    limitActions,
    usage: { usedTokens: 82_000, contextLength: 200_000 },
    quotas,
    git: null,
    worktrees: null,
    diff: null,
    files: null,
    actionsTool: null,
    terminalsTool: null,
    canOpenFiles: false,
    lists: { projects, threads: [...threads, board, loose, aside] },
    subAgents: [],
    sideThreads: [],
    terminals: [],
    onStopSubAgent: fn(),
    onForgetSubAgentLimit: fn(),
    onStopTerminal: fn(),
    onOpenTerminal: fn(),
    onQuoteInSideThread: fn(),
    prompts: [],
    onAnswerPermission: fn(),
    onAnswerQuestion: fn(),
    writing: null,
    cannotWrite: READ_ONLY,
    actions,
    sheet: null,
    onSheetChange: fn(),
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

// A finished thread on a phone that may only read: each turn's work is folded,
// as on the desktop, and there's no message box.
export const Reading: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getAllByText("Fix the flaky upload test")[0],
    ).toBeVisible();
    await expect(canvas.getByText("studio")).toBeVisible();
    await expect(canvas.getByText("Do that, and add a test.")).toBeVisible();
    const work = canvas.getAllByText(/^Worked for/)[0];
    await expect(canvas.queryByText("pnpm test auth")).toBeNull();
    await userEvent.click(work);
    await expect(await canvas.findByText("pnpm test auth")).toBeVisible();
    await expect(canvas.queryByRole("textbox")).toBeNull();
    await expect(
      canvas.getByRole("button", { name: /^This phone can only read/ }),
    ).toBeVisible();
    // The time, the model, a dot, and right after them Copy and the rest.
    const more = canvas.getAllByRole("button", { name: "Reply options" })[0];
    const copy = more.previousElementSibling;
    await expect(copy).toHaveAccessibleName("Copy");
    const dot = copy?.parentElement?.previousElementSibling;
    await expect(dot).toHaveTextContent("·");
    await expect(
      dot?.previousElementSibling?.querySelector("time"),
    ).toBeVisible();
    await userEvent.click(more);
    await expect(args.onSheetChange).toHaveBeenCalledWith("reply");

    await userEvent.click(canvas.getByRole("button", { name: "Tools" }));
    await expect(args.onSheetChange).toHaveBeenCalledWith("tools");
    await userEvent.click(canvas.getByRole("button", { name: "Back" }));
    await expect(args.onBack).toHaveBeenCalled();
  },
};

export const Running: Story = {
  args: {
    open: { kind: "thread", thread: checkout },
    entries: runningEntries,
    isSending: true,
    runningSince: (NOW_SECONDS - 95) * 1000,
    subAgents: [auditor, reviewer],
    terminals: terminals.slice(0, 1),
  },
  play: async ({ args, canvas, userEvent }) => {
    // One line under its name, which gives way at its end.
    await expect(
      canvas.getByText(
        "Running for 5m 0s · 1 sub-agent and 1 background terminal",
      ),
    ).toBeVisible();
    await expect(canvas.getByText(/Working for/)).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Tools" }));
    await expect(args.onSheetChange).toHaveBeenCalledWith("tools");
  },
};

// What there is to do with one, and to know of it.
export const Reply: Story = {
  args: { writing },
  render: Held,
  play: async ({ canvas, userEvent }) => {
    const buttons = canvas.getAllByRole("button", { name: "Reply options" });
    await userEvent.click(buttons[buttons.length - 1]);
    const sheet = await sheetOf("Reply");
    await expect(
      sheet.getAllByRole("option").map((row) => row.dataset.rowLabel)[0],
    ).toBe("Copy");
    await expect(sheet.getByText("Sent")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
};

export const Tools: Story = {
  args: {
    git: {
      checkout: {
        path: "/code.worktrees/task-12",
        branch: "task/12-login",
        isPrimary: false,
      },
      hasWorktrees: false,
      onOpen: fn(),
    },
    diff: { diff, onOpen: fn() },
    files: { onOpen: fn() },
    actionsTool: { onOpen: fn() },
    terminalsTool: { onOpen: fn() },
    open: { kind: "thread", thread: checkout },
    subAgents: [auditor, reviewer],
    sideThreads: [aside],
    sheet: "tools",
  },
  play: async ({ args, userEvent }) => {
    const sheet = await sheetOf("Tools");
    const tool = sheet.getByRole("option", { name: /^Diff/ });
    await expect(tool).toHaveTextContent("+31−1");
    await userEvent.click(tool);
    await expect(args.diff?.onOpen).toHaveBeenCalled();
    await userEvent.click(sheet.getByRole("option", { name: /^Files/ }));
    const git = sheet.getByRole("option", { name: /^Branches/ });
    await expect(within(git).getByText(/task\/12-login/)).toBeVisible();
    await userEvent.click(git);
    await expect(args.git?.onOpen).toHaveBeenCalled();
    await expect(args.files?.onOpen).toHaveBeenCalled();
    await userEvent.click(sheet.getByRole("option", { name: "Actions" }));
    await expect(args.actionsTool?.onOpen).toHaveBeenCalled();
    await userEvent.click(sheet.getByRole("option", { name: "Terminals" }));
    await expect(args.terminalsTool?.onOpen).toHaveBeenCalled();
    const rows = sheet.getAllByRole("option").slice(5);
    await expect(rows.map((r) => r.dataset.rowLabel)).toEqual([
      "Audit the sign-up flow, Running",
      "Review the tests, Failed",
      "What does the guard do?",
    ]);
    await expect(
      within(rows[1]).getByText("Failed 10m ago · opus"),
    ).toBeVisible();
    await expect(
      within(rows[0]).getByText(/^Running( for 1m)? · opus \(high\)$/),
    ).toBeVisible();
    // Only the one that works somewhere else says where.
    await expect(within(rows[1]).getByText("test/sign-up")).toBeVisible();
    await expect(within(rows[0]).queryByText(/login/)).toBeNull();
    rows[0].focus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(args.onOpenRelated).toHaveBeenCalledWith("reviewer");
  },
};

// The one the desktop's top bar would name: the one run last, of those that run.
export const ActionRunning: Story = {
  args: {
    actionsTool: {
      actions: [
        {
          id: "dev",
          name: "dev",
          command: "pnpm dev",
          run: { terminalId: "r1", status: "running", startedAt: 2 },
        },
        {
          id: "test",
          name: "test",
          command: "pnpm test --watch",
          run: { terminalId: "r2", status: "running", startedAt: 1 },
          isLastRun: true,
        },
      ],
      onOpen: fn(),
    },
    open: { kind: "thread", thread: checkout },
    sheet: "tools",
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByLabelText("Tools: test, dev running"),
    ).toBeVisible();
    const row = rowOf(await sheetOf("Tools"), "Actions");
    await expect(within(row).getByText("test")).toBeVisible();
    await expect(within(row).queryByText("dev")).toBeNull();
  },
};

// A phone that may only read has no message options to show them in.
export const Usage: Story = {
  args: { sheet: "tools" },
  play: async () => {
    const sheet = await sheetOf("Tools");
    await expect(sheet.getByText("41%")).toBeVisible();
    await expect(sheet.getByText("Claude Code limits")).toBeVisible();
    await expect(sheet.getByText("Codex limits")).toBeVisible();
    await expect(sheet.queryByText("Nothing here yet")).toBeNull();
  },
};

// A project's own thread leads to its board.
export const ProjectThreadTools: Story = {
  args: { sheet: "tools", onOpenBoard: fn() },
  play: async ({ args, userEvent }) => {
    await userEvent.click(rowOf(await sheetOf("Tools"), "Board"));
    await expect(args.onOpenBoard).toHaveBeenCalled();
  },
};

export const NoTools: Story = {
  args: { sheet: "tools", writing },
  play: async () => {
    await expect(await screen.findByText("Nothing here yet")).toBeVisible();
  },
};

// What a long press on its row in the list opens, too.
export const ThreadOptions: Story = {
  render: (args) => <Held {...args} />,
  play: async ({ args, canvas, userEvent }) => {
    canvas.getByRole("button", { name: "Thread options" }).focus();
    await userEvent.keyboard("{Enter}");
    const sheet = within(
      await screen.findByRole("dialog", { name: "Fix the flaky upload test" }),
    );
    await userEvent.click(sheet.getByRole("option", { name: "Mark as done" }));
    await expect(args.actions.onDoneChange).toHaveBeenCalledWith(true);
  },
};

// Just opened from its main thread's options.
export const EmptySideThread: Story = {
  args: {
    open: {
      kind: "thread",
      thread: {
        id: "aside",
        mainThreadId: "tests",
        state: "idle",
        updatedAt: NOW_SECONDS,
      },
    },
    entries: [],
    writing,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/Ask a quick side question/)).toBeVisible();
  },
};

// The app keeps the text, and which sheet is open.
function Held(args: Parameters<typeof ThreadScreen>[0]) {
  const [value, setValue] = useState(args.writing?.value ?? "");
  const [sheet, setSheet] = useSheets(args.sheet, args.onSheetChange);
  return (
    <ThreadScreen
      {...args}
      writing={
        args.writing && {
          ...args.writing,
          value,
          onChange: (next) => {
            setValue(next);
            args.writing?.onChange(next);
          },
        }
      }
      sheet={sheet}
      onSheetChange={setSheet}
    />
  );
}

const sheetOf = async (name: string) =>
  within(await screen.findByRole("dialog", { name }));
const box = () => screen.findByRole("textbox", { name: "Message" });

const git = {
  checkout: {
    path: "/code.worktrees/task-12",
    branch: "task/12-login",
    isPrimary: false,
  },
  hasWorktrees: false,
  onOpen: fn(),
  onSwitch: fn(),
};

// Under the message box: its worktree, which can't be changed from here, and on
// the right its branch, which can be switched. How much its agent asks is in
// the box, next to the model.
export const WhereItWorks: Story = {
  args: { writing, git },
  render: Held,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Branch: task/12-login" }),
    );
    await expect(git.onSwitch).toHaveBeenCalled();
    await userEvent.click(
      canvas.getByRole("button", { name: "Permission: Auto-review" }),
    );
    // Straight to its page.
    const sheet = await sheetOf("Permission");
    await userEvent.click(sheet.getByText("Ask first"));
    await expect(writing.onPick).toHaveBeenCalledWith({
      permission: "ask_first",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
};

const worktrees = {
  checkouts: {
    branch: "main",
    changedFileCount: 0,
    worktrees: [
      { path: "/code.worktrees/task-12", branch: "task/12-login" },
      { path: "/code.worktrees/spike", branch: "try-sqlite" },
    ],
    branches: ["main", "task/12-login", "try-sqlite"],
  },
  value: { kind: "worktree" as const, path: "/code.worktrees/task-12" },
  fixed: null,
  suggestBranch: () => "brave-otter",
  onChange: fn(async (pick: { kind: string }) => {
    if (pick.kind === "main") throw "The folder is gone.";
  }),
};

// It moves as soon as one is picked. What the computer refuses shows in the
// sheet, which stays open.
export const MovesToAnotherWorktree: Story = {
  args: { writing, git, worktrees },
  render: Held,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Worktree: task-12" }),
    );
    const sheet = await sheetOf("Worktrees");
    await userEvent.click(sheet.getByText("primary"));
    await expect(await sheet.findByText("The folder is gone.")).toBeVisible();
    await userEvent.click(sheet.getByText("spike"));
    await expect(worktrees.onChange).toHaveBeenLastCalledWith({
      kind: "worktree",
      path: "/code.worktrees/spike",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(canvas.getByRole("button", { name: "New worktree" }));
    await expect(worktrees.onChange).toHaveBeenLastCalledWith({
      kind: "new",
      branch: "brave-otter",
      base: "main",
    });
  },
};

// Not while the agent is at work: the sheet says so.
export const WorktreeWhileRunning: Story = {
  args: {
    writing,
    git,
    worktrees: { ...worktrees, fixed: fixedWorktree({}, true) },
  },
  render: Held,
  play: async ({ canvas, userEvent }) => {
    await expect(
      canvas.getByRole("button", { name: "New worktree" }),
    ).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(
      canvas.getByRole("button", { name: "Worktree: task-12" }),
    );
    const sheet = await sheetOf("Worktrees");
    await expect(
      sheet.getByText(/once the agent has finished its turn/),
    ).toBeVisible();
    worktrees.onChange.mockClear();
    await userEvent.click(sheet.getByText("primary"));
    await expect(worktrees.onChange).not.toHaveBeenCalled();
  },
};

// A project thread always works in the main checkout.
export const ProjectThreadWorktree: Story = {
  args: {
    writing,
    git: {
      ...git,
      checkout: { path: "/code", branch: "main", isPrimary: true },
    },
    worktrees: { ...worktrees, fixed: fixedWorktree({ isBoard: true }, false) },
  },
  render: Held,
  play: async ({ canvas }) => {
    const worktree = canvas.getByRole("group", { name: "Worktree: primary" });
    await expect(within(worktree).getByText("primary")).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Branch: main" }),
    ).toBeVisible();
  },
};

// A phone that may only read is told where, and can't change it there.
export const WhereItWorksOnlyRead: Story = {
  args: { git: { ...git, onSwitch: undefined } },
  play: async ({ canvas }) => {
    const branch = canvas.getByRole("group", { name: "Branch: task/12-login" });
    await expect(within(branch).getByText("task/12-login")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: /^Branch/ })).toBeNull();
    await expect(
      canvas.queryByRole("button", { name: /^Permission/ }),
    ).toBeNull();
  },
};

// Enter is a new line on a phone: only the button sends.
export const Writing: Story = {
  args: { writing },
  render: Held,
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.queryByText(READ_ONLY)).toBeNull();
    const send = canvas.getByRole("button", { name: /^Send/ });
    await expect(send).toHaveAttribute("aria-disabled", "true");
    const text = await box();
    await expect(messagePlaceholder(text)).toBe(
      "Ask the agent, @ for files/threads/terminal, / for commands, ! for shell",
    );
    await userEvent.click(text);
    await expect(writing.onWrite).toHaveBeenCalled();
    await userEvent.type(text, "First{Enter}second");
    await expect(messageText(text)).toBe("First\nsecond");
    await expect(writing.onSend).not.toHaveBeenCalled();
    await userEvent.click(send);
    await expect(writing.onSend).toHaveBeenCalledTimes(1);
  },
};

// Comments left on its diff wait here too, and go out with what's written.
export const Reviewing: Story = {
  args: {
    writing: {
      ...writing,
      review: {
        comments,
        onOpen: fn(),
        onDelete: fn(),
        onSend: fn(),
        isSending: false,
      },
    },
  },
  render: Held,
  play: async ({ args, canvas, userEvent }) => {
    const review = args.writing?.review;
    await userEvent.click(canvas.getByRole("button", { name: /^2 comments/ }));
    const sheet = await sheetOf("Review comments");
    const [first] = sheet.getAllByRole("option");
    await expect(
      within(first).getByText("middleware.ts, lines 10 to 11"),
    ).toBeVisible();
    await userEvent.click(first);
    await expect(review?.onOpen).toHaveBeenCalledWith(comments[0]);
    await userEvent.click(
      within(first).getByRole("button", { name: "Delete" }),
    );
    await expect(review?.onDelete).toHaveBeenCalledWith(comments[0]);
    await expect(review?.onOpen).toHaveBeenCalledTimes(1);
    await userEvent.click(
      sheet.getByRole("button", { name: "Send review (2)" }),
    );
    await expect(review?.onSend).toHaveBeenCalled();
  },
};

// Both go behind the turn, each by its own button.
export const QueueingAReview: Story = {
  args: {
    ...Reviewing.args,
    open: { kind: "thread", thread: checkout },
    entries: runningEntries,
    isSending: true,
  },
  render: Held,
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await box(), "And the docs");
    await expect(canvas.getByRole("button", { name: "Queue" })).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: /^2 comments/ }));
    await expect(
      (await sheetOf("Review comments")).getByRole("button", {
        name: "Queue review (2)",
      }),
    ).toBeVisible();
  },
};

// Stop stays where it was; what's typed goes behind the turn.
export const Queueing: Story = {
  args: {
    open: { kind: "thread", thread: checkout },
    entries: runningEntries,
    isSending: true,
    runningSince: (NOW_SECONDS - 95) * 1000,
    writing: {
      ...writing,
      onSend: fn(),
      queue,
      attachments: [attachment({ kind: "image" })],
    },
  },
  render: Held,
  play: async ({ args, canvas, userEvent }) => {
    const { writing: w } = args;
    if (!w) return;
    // Queue needs the room, so the chip only has the model.
    await expect(
      canvas.getByRole("button", {
        name: "Opus · High. Message options",
      }),
    ).toHaveTextContent(/^Opus$/);
    await userEvent.click(canvas.getByRole("button", { name: "Queue" }));
    await expect(w.onSend).toHaveBeenCalled();
    await userEvent.click(canvas.getByRole("button", { name: /^Stop/ }));
    await expect(w.onStop).toHaveBeenCalled();
    // One row for all of them.
    await userEvent.click(
      canvas.getByRole("button", { name: /^2 queued.*Then run the tests/ }),
    );
    const queued = await sheetOf("Queued messages");
    const rows = queued.getAllByRole("option");
    await expect(rows).toHaveLength(2);
    await userEvent.click(
      within(rows[0]).getByRole("button", { name: "Send now" }),
    );
    await expect(w.onSendQueuedNow).toHaveBeenCalledWith(queue[0].id);
    await userEvent.click(within(rows[1]).getByText("And open a PR"));
    await expect(args.onSheetChange).toHaveBeenCalledWith("queued-8");
  },
};

export const Queued: Story = {
  args: {
    open: { kind: "thread", thread: checkout },
    writing: {
      ...writing,
      queue: [queue[0], { ...queue[1], error: "The agent is turned off." }],
    },
    sheet: "queued-8",
  },
  render: Held,
  play: async ({ args, userEvent }) => {
    const { writing: w } = args;
    const sheet = within(
      await screen.findByRole("dialog", { name: "Queued message" }),
    );
    await expect(sheet.getByText("The agent is turned off.")).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Later" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await userEvent.click(sheet.getByRole("button", { name: "Earlier" }));
    await expect(w?.onMove).toHaveBeenCalledWith(8, 0);
    await userEvent.type(sheet.getByRole("textbox"), " today");
    await expect(sheet.queryByRole("button", { name: "Send now" })).toBeNull();
    await userEvent.click(sheet.getByRole("button", { name: "Save" }));
    await expect(w?.onEdit).toHaveBeenCalledWith(8, "And open a PR today");
    await expect(args.onSheetChange).toHaveBeenLastCalledWith(null);
  },
};

export const Options: Story = {
  args: { writing: { ...writing, onPick: fn() } },
  render: Held,
  play: async ({ args, canvas, userEvent }) => {
    const { writing: w } = args;
    await userEvent.click(
      canvas.getByRole("button", {
        name: "Opus · High. Message options",
      }),
    );
    const options = () => sheetOf("Message options");
    // Each setting is a row with what's picked under its name.
    await expect(
      (await options())
        .getAllByRole("option")
        .map((row) => row.dataset.rowLabel),
    ).toEqual([
      "Model: Opus · Claude Code",
      "Effort: High",
      "Permission: Auto-review",
      "Context usage: 41%",
    ]);
    await userEvent.click(rowOf(await options(), "Context usage: 41%"));
    const usage = await sheetOf("Context usage");
    // Only those of the agent that's picked.
    await expect(usage.getByText("Limits")).toBeInTheDocument();
    await expect(usage.getByText("Resets in 1h")).toBeInTheDocument();
    await expect(usage.queryByText("$12.40 / $50.00")).toBeNull();
    await userEvent.click(usage.getByRole("button", { name: "Back" }));

    // Picking goes back to the rows.
    await userEvent.click(rowOf(await options(), "Effort: High"));
    await userEvent.click(rowOf(await sheetOf("Effort"), "Max"));
    await expect(w?.onPick).toHaveBeenLastCalledWith({ effort: "max" });
    await userEvent.click(rowOf(await options(), "Permission: Auto-review"));
    const levels = await sheetOf("Permission");
    await expect(
      levels.getByRole("option", { selected: true }),
    ).toHaveAttribute("data-row-label", "Auto-review");
    await userEvent.click(levels.getByText("Full access"));
    await expect(w?.onPick).toHaveBeenLastCalledWith({
      permission: "full_access",
    });

    await userEvent.click(rowOf(await options(), "Model: Opus · Claude Code"));
    const list = await sheetOf("Model");
    await userEvent.type(list.getByRole("textbox"), "sonnet");
    await expect(list.queryByText("Opus")).toBeNull();
    // One takes a model by any name.
    await expect(list.getByText("Use “sonnet”")).toBeVisible();
    await userEvent.click(list.getByText("Sonnet"));
    await expect(w?.onPick).toHaveBeenLastCalledWith({
      agent: "claude",
      model: "sonnet",
    });
  },
};

// An agent with modes of its own has those in the permission levels' place.
export const AgentModes: Story = {
  args: {
    writing: {
      ...writing,
      options: {
        agent: { id: "codex", name: "Codex" },
        model: "",
        effort: {
          value: "e2",
          options: ["Off", "Low", "Medium", "High", "Highest"].map(
            (name, i) => ({ value: `e${i}`, name }),
          ),
        },
        mode: { value: "plan", options: [{ value: "plan", name: "Plan" }] },
        permission: "full_access",
      },
    },
    usage: null,
    sheet: "options",
  },
  render: Held,
  play: async ({ userEvent }) => {
    const sheet = await sheetOf("Message options");
    await expect(
      sheet.getAllByRole("option").map((row) => row.dataset.rowLabel),
    ).toEqual(["Model: Codex", "Effort: Medium", "Permission: Plan", "Limits"]);
    await userEvent.click(rowOf(sheet, "Permission: Plan"));
    const modes = await sheetOf("Permission");
    await expect(modes.getByRole("option", { selected: true })).toHaveAttribute(
      "data-row-label",
      "Plan",
    );
    await userEvent.click(modes.getByRole("button", { name: "Back" }));
    await userEvent.click(rowOf(sheet, "Limits"));
    await expect(
      (await sheetOf("Limits")).getByText("$12.40 / $50.00"),
    ).toBeInTheDocument();
  },
};

export const ModelsUnknown: Story = {
  args: {
    writing: { ...writing, models: null, modelsError: "It took too long." },
    sheet: "models",
  },
  play: async ({ args, userEvent }) => {
    await userEvent.click(
      await screen.findByRole("button", { name: "Try again" }),
    );
    await expect(args.writing?.onReloadModels).toHaveBeenCalled();
  },
};

export const Attach: Story = {
  args: { writing },
  render: Held,
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await box(), "Look at");
    const open = () =>
      userEvent.click(canvas.getByRole("button", { name: "Attach" }));
    await open();
    await userEvent.click(await screen.findByText("Take a photo"));
    await expect(writing.onTakePhoto).toHaveBeenCalled();
    await userEvent.click(screen.getByText("Photos"));
    await expect(writing.onPickPhotos).toHaveBeenCalled();
    await userEvent.click(screen.getByText("Files on this phone"));
    await expect(writing.onPickFiles).toHaveBeenCalled();
    await userEvent.click(
      screen.getByText("Mention a file, thread or terminal"),
    );
    await waitFor(async () =>
      expect(messageText(await box())).toBe("Look at @"),
    );
    await expect(writing.onMentionQuery).toHaveBeenLastCalledWith("");
  },
};

export const NoImages: Story = {
  args: {
    writing: { ...writing, options: { ...options, refusesImages: true } },
    sheet: "attach",
  },
  play: async () => {
    const sheet = within(await screen.findByRole("dialog", { name: "Attach" }));
    await expect(sheet.queryByText("Take a photo")).toBeNull();
    await expect(sheet.queryByText("Photos")).toBeNull();
    await expect(
      sheet.getByText("Claude Code doesn't accept images."),
    ).toBeVisible();
  },
};

// Nothing goes while a file is still on its way.
export const Uploading: Story = {
  args: {
    writing: {
      ...writing,
      value: "What's this?",
      uploads: [{ key: "a", name: "photo.jpg", progress: 0.4 }],
    },
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText("photo.jpg")).toBeVisible();
    await expect(canvas.getByText("40%")).toBeVisible();
    await expect(canvas.getByRole("button", { name: /^Send/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Cancel photo.jpg" }),
    );
    await expect(writing.onCancelUpload).toHaveBeenCalledWith("a");
  },
};

export const MentionsAndCommands: Story = {
  args: {
    writing: {
      ...writing,
      mentions: {
        files: [{ path: "src/login.tsx" }],
        threads: [checkout],
        terminals: [
          { id: "terminal:5f3a9c12-0000", name: "pnpm dev", source: "shell" },
        ],
      },
      resolveMention: (ref) =>
        ref.kind === "file" && ref.path === "src/login.tsx"
          ? fileChip(ref, "file")
          : null,
    },
  },
  render: Held,
  play: async ({ canvas, userEvent }) => {
    const text = await box();
    await userEvent.type(text, "See @log");
    // The editor reads what was typed in a moment.
    await waitFor(() =>
      expect(writing.onMentionQuery).toHaveBeenLastCalledWith("log"),
    );
    await userEvent.click(await canvas.findByText("login.tsx"));
    await waitFor(() => expect(messageText(text)).toBe("See @src/login.tsx "));
    await waitFor(() =>
      expect(within(text).getByText("login.tsx")).toBeVisible(),
    );
    // Its chip goes as a whole.
    await waitFor(() => expect(text).toHaveFocus());
    await userEvent.keyboard("{Backspace}{Backspace}");
    await waitFor(() => expect(messageText(text)).toBe("See "));

    // A terminal is picked the same way.
    writeMessage(text, "");
    await userEvent.type(text, "@terminal:");
    await userEvent.click(await canvas.findByText("pnpm dev"));
    await waitFor(() => expect(messageText(text)).toBe("@terminal:5f3a9c12 "));

    writeMessage(text, "");
    await userEvent.type(text, "/rev");
    await userEvent.click(
      await canvas.findByRole("option", { name: /review/ }),
    );
    await expect(messageText(text)).toBe("/review ");
  },
};

export const CannotSend: Story = {
  args: {
    writing: {
      ...writing,
      value: "Go on",
      options: { ...options, blocked: "Claude Code is turned off." },
    },
    errors: [{ id: "own", message: "Not connected to studio-laptop." }],
  },
  render: Held,
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByRole("button", { name: "Claude Code is turned off." }),
    ).toBeVisible();
    await expect(canvas.getByRole("button", { name: /^Send/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Not connected to studio-laptop." }),
    );
    await userEvent.click(
      (await sheetOf("Error")).getByRole("button", {
        name: "Dismiss",
      }),
    );
    await expect(args.onDismissError).toHaveBeenCalledWith("own");
  },
};

export const Help: Story = {
  args: { writing, sheet: "help" },
  render: Held,
  play: async ({ userEvent }) => {
    const sheet = await sheetOf("Commands");
    await expect(sheet.getByText("!command")).toBeVisible();
    await expect(
      sheet.getByText(/^Run a shell command directly: no permission prompt/),
    ).toBeVisible();
    // Picked, it's there to send.
    await userEvent.click(sheet.getByText("/review"));
    await expect(messageText(await box())).toBe("/review ");
  },
};

// In the message box's place, with the transcript still above it.
export const Permission: Story = {
  args: {
    open: { kind: "thread", thread: checkout },
    entries: runningEntries,
    writing,
    prompts: [permission],
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.queryByRole("textbox")).toBeNull();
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

// A plan is answered as in the desktop's Plan tab.
export const PlanToApprove: Story = {
  args: {
    open: { kind: "thread", thread: checkout },
    entries: runningEntries,
    writing,
    prompts: [planApproval],
    canRejectWithFeedback: true,
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Wants to start on this plan")).toBeVisible();
    await waitFor(async () => {
      await userEvent.click(
        canvas.getByRole("button", { name: "Reject with feedback" }),
      );
      await expect(canvas.getByLabelText("Feedback")).toHaveFocus();
    });
    const prompt = within(
      canvas.getByRole("region", { name: "Plan approval" }),
    );
    await userEvent.click(prompt.getByRole("button", { name: "Back" }));
    await expect(args.onAnswerPermission).not.toHaveBeenCalled();
    await userEvent.click(canvas.getByRole("button", { name: "Approve" }));
    await expect(args.onAnswerPermission).toHaveBeenCalledWith("plan", true);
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
    isSending: true,
    runningSince: auditor.startedAt * 1000,
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getAllByText("Audit the sign-up flow")[0],
    ).toBeVisible();
    await expect(
      canvas.getByText("opus (high) · Running for 48s"),
    ).toBeVisible();
    await expect(canvas.getByText(/Working for/)).toBeVisible();
  },
};

// Each line of a sub-agent's says what it runs on: there's no list beside it, as
// on the desktop.
export const SubAgentsModels: Story = {
  args: {
    entries: [
      {
        kind: "tool",
        id: "spawn",
        name: "spawn_sub_agent",
        args: {
          jobs: [
            { description: auditor.description, prompt: "Try each step." },
            { description: reviewer.description, prompt: "Read them all." },
          ],
        },
        result: "started",
      },
      {
        kind: "tool",
        id: "result",
        name: "sub_agent_result",
        args: { sub_thread_id: reviewer.id, description: reviewer.description },
        result: "Error: it stopped.",
      },
    ],
    subAgents: [auditor, { ...reviewer, model: "haiku" }],
  },
  play: async ({ canvas }) => {
    await expect(canvas.getAllByText("Sub-agent started ·")).toHaveLength(2);
    await expect(canvas.getByText("· opus")).toBeVisible();
    // Once where it started, once where it ended.
    await expect(canvas.getAllByText("· haiku")).toHaveLength(2);
  },
};

export const SideThread: Story = {
  args: { open: { kind: "thread", thread: aside } },
  play: async ({ canvas }) => {
    await expect(
      canvas.getAllByText("What does the guard do?")[0],
    ).toBeVisible();
    await expect(canvas.getByText(/^Side thread/)).toBeVisible();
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

const PIXEL =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

// Attached images are read from the computer and shown as the desktop shows
// them: thumbnails that open in the viewer, a step of its own for Back.
export const Images: Story = {
  args: {
    entries: [
      {
        id: "shots",
        kind: "text",
        role: "user",
        content: "This is what it looks like.",
        time: NOW_SECONDS * 1000,
        attachments: [
          attachment({
            id: "shot",
            kind: "image",
            name: "shot.png",
            mime: "image/png",
          }),
          attachment({
            id: "gone",
            kind: "image",
            name: "gone.png",
            mime: "image/png",
          }),
        ],
      },
    ],
    loadImage: fn(async ({ id }) => {
      if (id === "gone") throw new Error("That image is no longer there.");
      return PIXEL;
    }),
  },
  render: function OnThePhone(args) {
    const host = createStaticUiHost({ now: useUiHost().now, assetUrl: null });
    const [sheet, setSheet] = useSheets(args.sheet, args.onSheetChange);
    return (
      <UiHostProvider host={host}>
        <ThreadScreen {...args} sheet={sheet} onSheetChange={setSheet} />
      </UiHostProvider>
    );
  },
  play: async ({ args, canvas, userEvent }) => {
    const thumbnail = canvas.getByRole("button", { name: /shot\.png/ });
    await waitFor(() =>
      expect(thumbnail.querySelector("img")).toHaveAttribute("src", PIXEL),
    );
    await userEvent.click(thumbnail);
    await expect(args.onSheetChange).toHaveBeenCalledWith("image");
    const viewer = await screen.findByRole("dialog");
    await expect(
      within(viewer).getByRole("img", { name: "shot.png" }),
    ).toHaveAttribute("src", PIXEL);
    await userEvent.click(
      within(viewer).getByRole("button", { name: /close/i }),
    );
    await expect(args.onSheetChange).toHaveBeenLastCalledWith(null, true);
  },
};

const TODAY = Date.now();
const LAST_YEAR = TODAY - 365 * 24 * 60 * 60_000;

/** What was kept of it, while the computer can't be reached. */
export const Kept: Story = {
  args: {
    connection: {
      phase: "retrying",
      hostName: "studio-laptop",
      detail: "It stopped answering",
    },
    keptAt: TODAY,
  },
  play: async ({ canvas }) => {
    const said = `Offline · last updated ${formatClockTime(TODAY)}`;
    await expect(canvas.getByText(said)).toBeVisible();
    await expect(canvas.queryByText("It stopped answering")).toBeNull();
  },
};

export const KeptLongAgo: Story = {
  args: {
    connection: { phase: "offline", hostName: "studio-laptop" },
    keptAt: LAST_YEAR,
  },
  play: async ({ canvas }) => {
    const said = `Offline · last updated ${formatDateTime(LAST_YEAR)}`;
    await expect(canvas.getByText(said)).toBeVisible();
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
    await expect(
      canvas.getByText(/^Ask about your code, plan a change/),
    ).toBeVisible();
  },
};

export const Failed: Story = {
  args: { errors: [{ id: "1", message: "The provider is overloaded" }] },
  render: Held,
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "The provider is overloaded" }),
    );
    const sheet = await sheetOf("Error");
    await expect(sheet.queryByRole("button", { name: "Continue" })).toBeNull();
    await userEvent.click(sheet.getByRole("button", { name: "Dismiss" }));
    await expect(args.onDismissError).toHaveBeenCalledWith("1");
  },
};

const STOPPED =
  "Stopped after 50 agent iterations without finishing. Send Continue to keep going.";

// The app's own agent, after as many steps as it may take in one turn.
export const StoppedShort: Story = {
  args: {
    errors: [{ id: "1", message: STOPPED }],
    writing: {
      ...writing,
      onSendChoice: fn(),
      options: { ...options, canRetry: true },
    },
  },
  render: Held,
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: STOPPED }));
    await userEvent.click(
      (await sheetOf("Error")).getByRole("button", { name: "Continue" }),
    );
    await expect(args.writing?.onSendChoice).toHaveBeenCalledWith("Continue.");
  },
};

const rateLimit = {
  message: "You've hit your 5-hour limit",
  resetsAt: NOW_SECONDS + 3600,
};

// One row by the message box. What to do about it is in its sheet.
export const UsageLimit: Story = {
  args: { rateLimit, writing },
  render: Held,
  play: async ({ canvas, userEvent }) => {
    const open = async () => {
      await userEvent.click(
        canvas.getByRole("button", { name: "Usage limit reached" }),
      );
      return sheetOf("Usage limit reached");
    };
    await expect(
      (await open()).getByText(
        /You've hit your 5-hour limit\. Resume this turn/,
      ),
    ).toBeVisible();
    await userEvent.keyboard("{Escape}");
    const press = async (name: string) => {
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await userEvent.click((await open()).getByRole("button", { name }));
    };
    await press("Yes, resume automatically");
    await expect(limitActions.onArmAutoResume).toHaveBeenCalled();
    await press("Already reset");
    await expect(limitActions.onAlreadyReset).toHaveBeenCalled();
    await press("No");
    await expect(limitActions.onDismiss).toHaveBeenCalled();
    // One can still write.
    await expect(await box()).toBeVisible();
  },
};

export const ResumingByItself: Story = {
  args: { rateLimit: { ...rateLimit, isAutoResuming: true }, writing },
  render: Held,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /resuming in/ }));
    await expect(
      await screen.findByRole("button", { name: "Don't resume" }),
    ).toBeVisible();
  },
};

export const UsageLimitReadOnly: Story = {
  args: { rateLimit, limitActions: null },
  render: Held,
  play: async ({ canvas, userEvent }) => {
    await expect(
      canvas.getByRole("button", { name: /^This phone can only read/ }),
    ).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Usage limit reached" }),
    );
    const sheet = await sheetOf("Usage limit reached");
    await expect(sheet.getByText(/limit\. Resets at [^.]+\.$/)).toBeVisible();
    await expect(sheet.queryByRole("button", { name: "No" })).toBeNull();
  },
};

export const UsageLimitOnOlderComputer: Story = {
  args: {
    rateLimit,
    writing,
    limitActions: null,
    cannotResume:
      "Update AI Leash on studio-laptop to resume threads from here.",
  },
  render: Held,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Usage limit reached" }),
    );
    await expect(
      (await sheetOf("Usage limit reached")).getByText(
        /to resume threads from here/,
      ),
    ).toBeVisible();
  },
};

const limited: Agent = {
  ...reviewer,
  limitResetsAt: NOW_SECONDS + 3600,
};

const LIMITED =
  "1 sub-agent running · 1 sub-agent rate limited · 1 sub-agent was rate limited";

export const LimitedSubAgents: Story = {
  args: {
    open: { kind: "thread", thread: checkout },
    entries: runningEntries,
    subAgents: [
      auditor,
      limited,
      { ...limited, id: "early", limitResetsAt: NOW_SECONDS - 3600 },
    ],
  },
  render: Held,
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", {
        name: LIMITED,
      }),
    );
    const sheet = await sheetOf(LIMITED);
    const rows = sheet.getAllByRole("treeitem");
    await expect(rows.map((row) => row.dataset.rowLabel)).toEqual([
      "Review the tests",
      "Review the tests",
      "Audit the sign-up flow",
    ]);
    await expect(sheet.getByText(/^Rate limited · resets/)).toBeVisible();
    await expect(sheet.getByText(/^Was rate limited · reset/)).toBeVisible();
    await userEvent.click(
      within(rows[0]).getByRole("button", { name: "Remove from the list" }),
    );
    await expect(args.onForgetSubAgentLimit).toHaveBeenCalledWith("reviewer");
  },
};

// What runs under it, each with its own Stop; a finished one isn't there.
export const RunningSubAgents: Story = {
  args: {
    open: { kind: "thread", thread: checkout },
    entries: runningEntries,
    subAgents: [auditor, reviewer],
  },
  render: Held,
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "1 sub-agent running" }),
    );
    const sheet = await sheetOf("1 sub-agent running");
    const rows = sheet.getAllByRole("treeitem");
    await expect(rows).toHaveLength(1);
    await expect(within(rows[0]).getByText("48s")).toBeVisible();
    await userEvent.click(
      within(rows[0]).getByRole("button", { name: "Stop sub-agent" }),
    );
    await expect(args.onStopSubAgent).toHaveBeenCalledWith("auditor");
    await expect(args.onOpenRelated).not.toHaveBeenCalled();
    await userEvent.click(within(rows[0]).getByText("Audit the sign-up flow"));
    await expect(args.onOpenRelated).toHaveBeenCalledWith("auditor");
  },
};

export const RunningSubAgentsReadOnly: Story = {
  args: {
    ...RunningSubAgents.args,
    onStopSubAgent: undefined,
    sheet: "running",
  },
  play: async () => {
    const sheet = await sheetOf("1 sub-agent running");
    await expect(sheet.getByText("Audit the sign-up flow")).toBeVisible();
    await expect(
      sheet.queryByRole("button", { name: "Stop sub-agent" }),
    ).toBeNull();
  },
};

const RUNNING = "1 sub-agent and 3 background terminals running";

// Under whoever started them, then the thread's own. A sub-agent that has
// finished is only there for what it left running.
export const BackgroundTerminals: Story = {
  args: {
    open: { kind: "thread", thread: checkout },
    entries: runningEntries,
    subAgents: [auditor, reviewer],
    terminals,
  },
  render: Held,
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: RUNNING }));
    const sheet = await sheetOf(RUNNING);
    const rows = sheet.getAllByRole("treeitem");
    await expect(
      rows.map((row) => [row.getAttribute("aria-level"), row.dataset.rowLabel]),
    ).toEqual([
      ["1", "Review the tests"],
      ["2", "Tests"],
      ["1", "Audit the sign-up flow"],
      ["2", "Dev server"],
      ["1", "pnpm storybook"],
    ]);
    await expect(within(rows[0]).getByText("Waiting")).toBeVisible();
    await expect(within(rows[0]).queryByRole("button")).toBeNull();
    await expect(within(rows[4]).getByText("4m 0s")).toBeVisible();
    // A terminal shows what it said.
    await userEvent.click(within(rows[4]).getByText("pnpm storybook"));
    await expect(args.onOpenRelated).not.toHaveBeenCalled();
    await expect(args.onOpenTerminal).toHaveBeenLastCalledWith(
      terminals.find((t) => t.command === "pnpm storybook")?.id,
    );
    const stop = within(rows[3]).getByRole("button", { name: "Stop terminal" });
    await userEvent.click(stop);
    await expect(args.onStopTerminal).toHaveBeenCalledWith("server");
    await userEvent.click(within(rows[0]).getByText("Review the tests"));
    await expect(args.onOpenRelated).toHaveBeenCalledWith("reviewer");
  },
};

export const BackgroundTerminalsReadOnly: Story = {
  args: {
    open: { kind: "thread", thread: checkout },
    terminals: terminals.slice(0, 1),
    onStopTerminal: undefined,
    onOpenTerminal: undefined,
    sheet: "running",
  },
  play: async () => {
    const sheet = await sheetOf("1 background terminal running");
    await expect(sheet.getByText("pnpm storybook")).toBeVisible();
    await expect(
      sheet.queryByRole("button", { name: "Stop terminal" }),
    ).toBeNull();
  },
};

const plans: ThreadPlans = {
  todo: {
    planId: "todo",
    items: [
      { text: "Read the guard", status: "completed" },
      { text: "Move it to the layout", status: "in_progress" },
      { text: "Test the redirect", status: "pending" },
    ],
  },
  proposal: {
    planId: "plan",
    text: "## Move the guard\n\nOnly the layout needs it.",
    approval: "approved",
  },
};

export const Todos: Story = {
  args: { writing, plans },
  render: Held,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", {
        name: /^1 of 3 done.*Move it to the layout/,
      }),
    );
    const sheet = await sheetOf("To-dos");
    await expect(
      sheet.getAllByRole("option").map((row) => row.dataset.rowLabel),
    ).toEqual(["Read the guard", "Move it to the layout", "Test the redirect"]);
  },
};

// Once all of it is done and the turn is over, only the transcript has it.
export const TodosDone: Story = {
  args: {
    writing,
    plans: {
      proposal: null,
      todo: {
        planId: "todo",
        items: [{ text: "Read the guard", status: "completed" }],
      },
    },
  },
  play: async ({ canvas }) => {
    await expect(await box()).toBeVisible();
    await expect(canvas.queryByText("1 of 1 done")).toBeNull();
  },
};

export const Plan: Story = {
  args: { writing, plans },
  render: Held,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Tools" }));
    await userEvent.click(rowOf(await sheetOf("Tools"), "Plan"));
    const sheet = await sheetOf("Plan");
    await expect(
      sheet.getByRole("heading", { name: "Move the guard" }),
    ).toBeVisible();
    await expect(sheet.getByText("Approved")).toBeVisible();
  },
};

// The desktop's order: its banners, then its message box's drawers.
export const EverythingAtOnce: Story = {
  args: {
    errors: [{ id: "1", message: "The provider is overloaded" }],
    sessionLost: "The session wasn't found",
    isHistoryHidden: true,
    rateLimit,
    subAgents: [auditor],
    plans,
    writing: {
      ...writing,
      options: { ...options, blocked: "Claude Code is turned off." },
      noVisionModel: "llama3.2",
      queue,
      review: {
        comments,
        onOpen: fn(),
        onDelete: fn(),
        onSend: fn(),
        isSending: false,
      },
    },
  },
  play: async ({ canvas }) => {
    const labels = [
      "The provider is overloaded",
      "Couldn't restore the agent session",
      "Claude Code is turned off.",
      "Earlier history not shared",
      "This model can't see images",
      "Usage limit reached",
      "1 sub-agent running",
      "1 of 3 done",
      "2 comments",
      "2 queued",
    ];
    const buttons = canvas
      .getAllByRole("button")
      .map((b) => labels.findIndex((label) => b.textContent?.startsWith(label)))
      .filter((index) => index >= 0);
    await expect(buttons).toEqual(labels.map((_, i) => i));
  },
};

// Holding a text selects it, which nothing but the selection itself tells of.
const select = async (element: HTMLElement) => {
  const doc = element.ownerDocument;
  const range = doc.createRange();
  range.selectNodeContents(element);
  doc.getSelection()?.removeAllRanges();
  doc.getSelection()?.addRange(range);
  doc.dispatchEvent(new Event("selectionchange"));
};

export const Quoting: Story = {
  args: { writing: { ...writing, value: "Why this?" } },
  render: Held,
  play: async ({ args, canvas, userEvent }) => {
    const text = canvas.getByText("Do that, and add a test.");
    await select(text);
    await userEvent.click(await canvas.findByRole("button", { name: "Quote" }));
    await waitFor(async () =>
      expect(messageText(await box())).toBe(
        "Why this?\n\n> Do that, and add a test.\n\n",
      ),
    );
    await expect(canvas.queryByRole("button", { name: "Quote" })).toBeNull();
    await select(text);
    await userEvent.click(
      await canvas.findByRole("button", { name: "Side thread" }),
    );
    await expect(args.onQuoteInSideThread).toHaveBeenCalledWith(
      "Do that, and add a test.",
    );
  },
};

// There's nowhere for it to go.
export const NoQuotingOnReadOnly: Story = {
  play: async ({ canvas }) => {
    await select(canvas.getByText("Do that, and add a test."));
    await expect(canvas.queryByRole("button", { name: "Quote" })).toBeNull();
  },
};

// Its thread has it go on, or lets it go: there's nothing to answer here.
export const LimitedSubAgent: Story = {
  args: { open: { kind: "sub-agent", subAgent: limited }, rateLimit },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(/^opus · Rate limited · resets/),
    ).toBeVisible();
    await expect(canvas.queryByText("Usage limit reached")).toBeNull();
  },
};

// The desktop's banners, as lines by the message box that open the rest.
export const AgentNotices: Story = {
  args: {
    sessionLost: "The session wasn't found",
    isHistoryHidden: true,
    writing: { ...writing, noVisionModel: "llama3.2" },
  },
  render: Held,
  play: async ({ args, canvas, userEvent }) => {
    // Two share a row, and the third has one of its own.
    await expect(
      canvas.getByRole("button", {
        name: /^Couldn't restore the agent session/,
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: /^Earlier history not shared/ }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: /^This model can't see images/ }),
    ).toBeVisible();

    await userEvent.click(
      canvas.getByRole("button", { name: /^This model can't see images/ }),
    );
    await expect(
      await screen.findByText(/^llama3\.2 doesn't accept images/),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Done" }));

    await userEvent.click(
      canvas.getByRole("button", { name: /^Earlier history not shared/ }),
    );
    await expect(
      await screen.findByText(/^Claude Code doesn't support resuming/),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await expect(args.onDismissHistory).toHaveBeenCalled();

    await userEvent.click(
      canvas.getByRole("button", {
        name: /^Couldn't restore the agent session/,
      }),
    );
    await expect(
      await screen.findByText(
        "The session wasn't found. This agent no longer remembers this thread.",
      ),
    ).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "Start a new agent session" }),
    );
    await expect(args.writing?.onNewSession).toHaveBeenCalled();
  },
};
