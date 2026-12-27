import type { PanelEntry } from "@ai-leash/core/transcript";
import type { SubAgent as Agent, Thread } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import { createStaticUiHost, UiHostProvider, useUiHost } from "../host";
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
  projects,
  question,
  queue,
  quotas,
  threads,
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
};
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
  mentions: { files: [], threads: [] },
  isHelpOpen: false,
  onCloseHelp: fn(),
  onPick: fn(),
  models,
  modelsError: null,
  onReloadModels: fn(),
  onTakePhoto: fn(),
  onPickPhotos: fn(),
  onPickFiles: fn(),
  onSendChoice: fn(),
  onRetry: fn(),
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
    errors: [],
    onDismissError: fn(),
    rateLimit: null,
    limitActions,
    usage: { usedTokens: 82_000, contextLength: 200_000 },
    quotas,
    git: null,
    diff: null,
    files: null,
    canOpenFiles: false,
    lists: { projects, threads: [...threads, board, loose, aside] },
    subAgents: [],
    sideThreads: [],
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
    await expect(canvas.getByText(READ_ONLY)).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Retry" })).toBeNull();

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
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("studio · Task 12")).toBeVisible();
    await expect(canvas.getByText(/Working for/)).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "1 sub-agent running" }),
    );
    await expect(args.onSheetChange).toHaveBeenCalledWith("tools");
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
    open: { kind: "thread", thread: checkout },
    subAgents: [auditor, reviewer],
    sideThreads: [aside],
    sheet: "tools",
  },
  play: async ({ args, userEvent }) => {
    const sheet = within(await screen.findByRole("dialog", { name: "Tools" }));
    const tool = sheet.getByRole("option", { name: /^Diff/ });
    await expect(tool).toHaveTextContent("3 files +31 −1");
    await userEvent.click(tool);
    await expect(args.diff?.onOpen).toHaveBeenCalled();
    await userEvent.click(sheet.getByRole("option", { name: /^Files/ }));
    const git = sheet.getByRole("option", { name: /^Branches/ });
    await expect(
      within(git).getByText("Worktree · task/12-login"),
    ).toBeVisible();
    await userEvent.click(git);
    await expect(args.git?.onOpen).toHaveBeenCalled();
    await expect(args.files?.onOpen).toHaveBeenCalled();
    const rows = sheet.getAllByRole("option").slice(3);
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

// A phone that may only read has no message options to show them in.
export const Usage: Story = {
  args: { sheet: "tools" },
  play: async () => {
    const sheet = within(await screen.findByRole("dialog", { name: "Tools" }));
    await expect(sheet.getByText("41% · 82k of 200k")).toBeVisible();
    await expect(sheet.getByText("Claude Code limits")).toBeVisible();
    await expect(sheet.getByText("Codex limits")).toBeVisible();
    await expect(sheet.queryByText("Nothing here yet")).toBeNull();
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
      await screen.findByRole("dialog", { name: "Thread options" }),
    );
    await expect(sheet.getByText("Fix the flaky upload test")).toBeVisible();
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
  const [sheet, setSheet] = useState(args.sheet);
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
      onSheetChange={(next) => {
        setSheet(next);
        args.onSheetChange(next);
      }}
    />
  );
}

const box = () => screen.findByRole("textbox", { name: "Message" });

// Enter is a new line on a phone: only the button sends.
export const Writing: Story = {
  args: { writing },
  render: Held,
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.queryByText(READ_ONLY)).toBeNull();
    const send = canvas.getByRole("button", { name: /^Send/ });
    await expect(send).toHaveAttribute("aria-disabled", "true");
    const text = await box();
    await expect(text).toHaveAttribute("placeholder", "Message Claude Code");
    await userEvent.click(text);
    await expect(writing.onWrite).toHaveBeenCalled();
    await userEvent.type(text, "First{Enter}second");
    await expect(text).toHaveValue("First\nsecond");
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
  play: async ({ args, canvas, userEvent }) => {
    const review = args.writing?.review;
    await expect(
      canvas.getByPlaceholderText("Add an overall note"),
    ).toBeVisible();
    await userEvent.click(canvas.getByText("src/middleware.ts:10–11"));
    await expect(review?.onOpen).toHaveBeenCalledWith(comments[0]);
    await userEvent.click(
      canvas.getByRole("button", { name: "Send review (2)" }),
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
    await expect(
      canvas.getByRole("button", { name: "Queue review (2)" }),
    ).toBeVisible();
    await userEvent.type(canvas.getByRole("textbox"), "And the docs");
    await expect(canvas.getByRole("button", { name: "Queue" })).toBeVisible();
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
    // The buttons leave no room for the summary's words.
    await expect(
      canvas.getByRole("button", { name: "Opus · High · Auto-review" }),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Queue" }));
    await expect(w.onSend).toHaveBeenCalled();
    await userEvent.click(canvas.getByRole("button", { name: /^Stop/ }));
    await expect(w.onStop).toHaveBeenCalled();
    const queued = canvas.getByRole("listbox", { name: "Queued messages" });
    const rows = within(queued).getAllByRole("option");
    await expect(rows).toHaveLength(2);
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
    await expect(sheet.getByText("2 of 2")).toBeVisible();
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
      canvas.getByRole("button", { name: "Opus · High · Auto-review" }),
    );
    const sheet = within(
      await screen.findByRole("dialog", { name: "Message options" }),
    );
    await expect(sheet.getByText("41% · 82k of 200k")).toBeVisible();
    // Only those of the agent that's picked.
    await expect(sheet.getByText("Limits")).toBeInTheDocument();
    await expect(sheet.getByText("resets in 1h")).toBeInTheDocument();
    await expect(sheet.queryByText("$12.40 / $50.00")).toBeNull();
    await userEvent.click(sheet.getByRole("radio", { name: "Max" }));
    await expect(w?.onPick).toHaveBeenLastCalledWith({ effort: "max" });
    const levels = sheet.getByRole("listbox", { name: "Permission" });
    await expect(
      within(levels).getByRole("option", { selected: true }),
    ).toHaveAttribute("data-row-label", "Auto-review");
    await userEvent.click(within(levels).getByText("Full access"));
    await expect(w?.onPick).toHaveBeenLastCalledWith({
      permission: "full_access",
    });

    await userEvent.click(sheet.getByText("Opus"));
    const list = within(await screen.findByRole("dialog", { name: "Models" }));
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

// An agent with modes of its own has those in the permission levels' place, and
// more effort levels than fit side by side are a list.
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
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Codex · Medium · Plan")).toBeInTheDocument();
    const lists = await screen.findAllByRole("listbox");
    const names = lists.map((l) => l.getAttribute("aria-label"));
    await expect(names).toEqual(["Model", "Effort", "Mode"]);
    await expect(screen.queryByText("Context")).toBeNull();
    await expect(screen.getByText("$12.40 / $50.00")).toBeInTheDocument();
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
    await userEvent.click(screen.getByText("Mention a file or thread"));
    await waitFor(async () => expect(await box()).toHaveValue("Look at @"));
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
    await expect(canvas.getByText("photo.jpg, 40%")).toBeInTheDocument();
    await expect(canvas.getByRole("button", { name: /^Send/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await userEvent.click(
      canvas.getByRole("button", { name: /Remove photo\.jpg/ }),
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
      },
    },
  },
  render: Held,
  play: async ({ canvas, userEvent }) => {
    const text = await box();
    await userEvent.type(text, "See @log");
    await expect(writing.onMentionQuery).toHaveBeenLastCalledWith("log");
    await userEvent.click(await canvas.findByText("login.tsx"));
    await waitFor(() => expect(text).toHaveValue("See @src/login.tsx "));
    // A picked one goes as a whole.
    await waitFor(() => expect(text).toHaveFocus());
    await userEvent.keyboard("{Backspace}{Backspace}");
    await waitFor(() => expect(text).toHaveValue("See "));

    await userEvent.clear(text);
    await userEvent.type(text, "/rev");
    await userEvent.click(await canvas.findByText("/review"));
    await expect(text).toHaveValue("/review ");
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
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Claude Code is turned off.")).toBeVisible();
    await expect(canvas.getByRole("button", { name: /^Send/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await userEvent.click(canvas.getByRole("button", { name: "Dismiss" }));
    await expect(args.onDismissError).toHaveBeenCalledWith("own");
  },
};

export const Help: Story = {
  args: { writing: { ...writing, isHelpOpen: true } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("/review")).toBeVisible();
    await expect(canvas.getByText("!command")).toBeVisible();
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
      canvas.getByText("Sub-agent · Running · opus (high)"),
    ).toBeVisible();
    await expect(canvas.getByText(/Working for/)).toBeVisible();
  },
};

export const SideThread: Story = {
  args: { open: { kind: "thread", thread: aside } },
  play: async ({ canvas }) => {
    await expect(
      canvas.getAllByText("What does the guard do?")[0],
    ).toBeVisible();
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

const rateLimit = {
  message: "You've hit your 5-hour limit",
  resetsAt: NOW_SECONDS + 3600,
};

// The desktop's banner, its buttons big enough for a finger.
export const UsageLimit: Story = {
  args: { rateLimit, writing },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText("Usage limit reached")).toBeVisible();
    await expect(
      canvas.getByText(/You've hit your 5-hour limit\. Resume this turn/),
    ).toBeVisible();
    const press = (name: string) =>
      userEvent.click(canvas.getByRole("button", { name }));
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
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/resuming in/)).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Don't resume" }),
    ).toBeVisible();
  },
};

export const UsageLimitReadOnly: Story = {
  args: { rateLimit, limitActions: null },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/limit\. Resets at [^.]+\.$/)).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "No" })).toBeNull();
    await expect(canvas.getByText(READ_ONLY)).toBeVisible();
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
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/to resume threads from here/)).toBeVisible();
  },
};

const limited: Agent = {
  ...reviewer,
  limitResetsAt: NOW_SECONDS + 3600,
};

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
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", {
        name: "1 sub-agent running · 1 sub-agent rate limited · 1 sub-agent was rate limited",
      }),
    );
    const sheet = within(await screen.findByRole("dialog", { name: "Tools" }));
    await expect(sheet.getByText(/^Rate limited · resets/)).toBeVisible();
    await expect(sheet.getByText(/^Was rate limited · reset/)).toBeVisible();
  },
};

// Its thread has it go on, or lets it go: there's nothing to answer here.
export const LimitedSubAgent: Story = {
  args: { open: { kind: "sub-agent", subAgent: limited }, rateLimit },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(/^Sub-agent · Rate limited · resets .* · opus$/),
    ).toBeVisible();
    await expect(canvas.queryByText("Usage limit reached")).toBeNull();
  },
};
