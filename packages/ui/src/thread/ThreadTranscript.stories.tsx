import {
  applyThreadEvent,
  EMPTY_THREAD_STATE,
  type PanelEntry,
  type ThreadEvent,
  userEntry,
} from "@ai-leash/core/transcript";
import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, waitFor } from "storybook/test";
import { createStaticUiHost, UiHostProvider } from "../host";
import {
  attachment,
  betweenThreads,
  mixed,
  NOW,
  PLAN_TEXT,
  PROJECT_THREAD,
  running,
  SUB_AGENT,
  surface,
  TASK_THREAD,
  thread,
} from "./storyFixtures";
import ThreadTranscript, {
  type ThreadTranscriptProps,
} from "./ThreadTranscript";

const openPath = fn();
const host = createStaticUiHost({
  now: () => NOW,
  openPath,
  copyText: async () => {},
});

const onOpenThread = fn();
const onOpenSubAgent = fn();
const onPreviewFile = fn();
const onOpenPlan = fn();

const meta = {
  title: "Thread/ThreadTranscript",
  component: ThreadTranscript,
  args: {
    entries: thread,
    sending: false,
    surface: {
      ...surface,
      onOpenThread,
      onOpenSubAgent,
      onPreviewFile,
      onOpenPlan,
      currentPlanText: PLAN_TEXT,
    },
  },
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <UiHostProvider host={host}>
        <VStack height="80vh" width="100%">
          <Story />
        </VStack>
      </UiHostProvider>
    ),
  ],
} satisfies Meta<typeof ThreadTranscript>;

export default meta;
type Story = StoryObj<typeof meta>;

// What Tab stops at in the transcript: rows, and any control left in the
// tab order (none should be).
function tabStops(root: HTMLElement): Element[] {
  return Array.from(
    root.querySelectorAll(
      '[data-transcript-row], [data-transcript-control], [data-transcript-tool-rows] > div > [role="button"]',
    ),
  ).filter((el) => el.getAttribute("tabindex") === "0");
}

function focused(root: HTMLElement): Element | null {
  return root.ownerDocument.activeElement;
}

// One tab stop, however many messages: Tab enters at the latest, ↑ ↓ move
// between messages, → steps into a message's controls (Copy, Retry) and ←
// back out, and the stop follows to the message left.
export const Thread: Story = {
  play: async ({ canvas, canvasElement, userEvent }) => {
    await expect(
      canvas.getByText(/the layout no longer redirects/),
    ).toBeVisible();
    await waitFor(() => expect(tabStops(canvasElement)).toHaveLength(1));
    const [latest] = tabStops(canvasElement);
    await expect(latest).toHaveAttribute("data-transcript-row");
    (latest as HTMLElement).focus();
    await userEvent.keyboard("{ArrowUp}");
    const above = focused(canvasElement);
    await expect(above).not.toBe(latest);
    await expect(above).toHaveAttribute("data-transcript-row");
    await expect(tabStops(canvasElement)).toEqual([above]);
    await userEvent.keyboard("{ArrowDown}");
    await expect(latest).toHaveFocus();
    // Into the latest reply's controls, along them, and back out.
    await userEvent.keyboard("{ArrowRight}");
    const first = focused(canvasElement);
    await expect(first).not.toBe(latest);
    await expect(latest.contains(first)).toBe(true);
    await userEvent.keyboard("{End}");
    await expect(
      canvas.getAllByRole("button", { name: "Retry" })[0],
    ).toHaveFocus();
    await expect(tabStops(canvasElement)).toEqual([latest]);
    await userEvent.keyboard("{Escape}");
    await expect(latest).toHaveFocus();
    await userEvent.keyboard("{Home}");
    await waitFor(() =>
      expect(focused(canvasElement)).toBe(
        canvasElement.querySelector("[data-transcript-row]"),
      ),
    );
  },
};

// With work unfolded, each tool call is a row; an `.html` file has Preview,
// the current plan has Open, and a mention opens through the host.
export const Work: Story = {
  args: {
    collapseFinishedTurns: false,
    entries: [
      ...thread,
      {
        kind: "text",
        role: "user",
        content: "Mock it up.",
        time: NOW - 60_000,
      },
      {
        kind: "tool",
        callId: "h1",
        name: "write_file",
        args: { path: "mockups/login.html" },
        result: "Wrote mockups/login.html",
      },
      {
        kind: "plan",
        planId: "plan",
        plan: { kind: "text", text: PLAN_TEXT, approval: "pending" },
      },
    ],
  },
  play: async ({ canvas, userEvent }) => {
    canvas.getByRole("button", { name: "Preview" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(onPreviewFile).toHaveBeenCalledWith("mockups/login.html");
    await userEvent.click(canvas.getByRole("button", { name: "Open" }));
    await expect(onOpenPlan).toHaveBeenCalled();
    await userEvent.click(canvas.getByRole("button", { name: /login\.ts/ }));
    await expect(openPath).toHaveBeenCalledWith(
      "/repo/src/auth/login.ts",
      undefined,
      undefined,
    );
  },
};

// A finished turn is one "Worked for" row over its answer, which opens to its
// steps; `isLastWorkOpen` opens it from outside.
export const LastWorkOpen: Story = {
  args: { isLastWorkOpen: true },
  play: async ({ canvas, userEvent }) => {
    const row = canvas.getAllByRole("button", { name: /Worked for/ }).pop();
    if (!row) throw new Error("no finished turn");
    await expect(row).toHaveAttribute("aria-expanded", "true");
    // It's still the reader's to fold.
    await userEvent.click(row);
    await expect(row).toHaveAttribute("aria-expanded", "false");
  },
};

// The thread moved to another agent, with the note the one before wrote for
// it; `isLastHandoffOpen` opens it from outside.
export const HandoffOpen: Story = {
  args: {
    isLastHandoffOpen: true,
    entries: [
      ...thread,
      {
        kind: "agent_switch",
        change: {
          from: { agent: "GitHub Copilot", model: "Auto" },
          to: { agent: "Antigravity" },
          handoff: "handedOff",
          note: "**Next:** the login redirect has no test yet.",
        },
        time: NOW - 60_000,
      },
      {
        kind: "text",
        role: "user",
        content: "Add a test for it.",
        time: NOW - 60_000,
      },
    ],
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText(/has no test yet/)).toBeVisible();
    // It's still the reader's to fold.
    await userEvent.click(canvas.getByRole("button", { name: "Hide" }));
    await expect(canvas.queryByText(/has no test yet/)).toBeNull();
  },
};

// The running turn's time counts from the message that opened it, on the
// host's clock.
export const Running: Story = {
  args: { entries: running, sending: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/1m 5s/)).toBeVisible();
  },
};

// A turn well under way: what's running now and under it the latest message,
// with everything before behind "Earlier steps".
export const RunningFolded: Story = {
  args: {
    entries: [
      ...running.slice(0, -1),
      {
        kind: "tool",
        callId: "f1",
        name: "read_file",
        args: { path: "package.json" },
        result: "{}",
      },
      {
        kind: "text",
        role: "assistant",
        content: "Two suites here.",
        time: NOW - 50_000,
      },
      {
        kind: "tool",
        callId: "f2",
        name: "run_shell_command",
        args: { command: "pnpm lint" },
        result: "clean",
      },
      {
        kind: "text",
        role: "assistant",
        content: "Lint is clean. Running **both suites** now.",
        time: NOW - 40_000,
      },
      ...["pnpm test:ui", "pnpm test:core", "cargo test"].map(
        (command, i): PanelEntry => ({
          kind: "tool",
          callId: `r${i}`,
          name: "run_shell_command",
          args: { command },
        }),
      ),
    ],
    sending: true,
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText(/Lint is clean/)).toBeVisible();
    for (const command of ["pnpm test:ui", "pnpm test:core", "cargo test"]) {
      await expect(canvas.getByText(command)).toBeVisible();
      await expect(
        canvas
          .getByText(command)
          .compareDocumentPosition(canvas.getByText(/Lint is clean/)) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    await expect(canvas.queryByText("Two suites here.")).toBeNull();
    await userEvent.click(canvas.getByText("Earlier steps"));
    await expect(canvas.getByText("Two suites here.")).toBeVisible();
  },
};

// The latest message has steps after it: last while the fold is closed,
// back between the tool calls it was said between while it's open.
export const RunningMessageInPlace: Story = {
  args: {
    entries: [
      ...running.slice(0, -1),
      ...["ls", "Lint next.", "pnpm lint", "pnpm test"].map(
        (step, i): PanelEntry =>
          i === 1
            ? {
                kind: "text",
                role: "assistant",
                content: step,
                time: NOW - 40_000,
              }
            : {
                kind: "tool",
                callId: `p${i}`,
                name: "run_shell_command",
                args: { command: step },
                result: i === 3 ? undefined : "ok",
              },
      ),
    ],
    sending: true,
  },
  play: async ({ canvas, userEvent }) => {
    const isBefore = (a: string, b: string) =>
      Boolean(
        canvas.getByText(a).compareDocumentPosition(canvas.getByText(b)) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      );
    const fold = canvas.getByRole("button", { name: /Earlier steps/ });
    await expect(isBefore("Earlier steps", "pnpm test")).toBe(true);
    await expect(isBefore("pnpm test", "Lint next.")).toBe(true);
    await userEvent.click(fold);
    await expect(canvas.getAllByText("Lint next.")).toHaveLength(1);
    await expect(isBefore("Lint next.", "pnpm lint")).toBe(true);
    await expect(isBefore("pnpm lint", "pnpm test")).toBe(true);
    await userEvent.click(fold);
    await expect(canvas.getByText("Lint next.")).toBeVisible();
    await expect(canvas.queryByText("pnpm lint")).toBeNull();
  },
};

// Other threads and sub-agents by name, each opened through the surface.
export const BetweenThreads: Story = {
  args: { entries: betweenThreads },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getAllByRole("button", { name: "Project thread" })[0],
    );
    await expect(onOpenThread).toHaveBeenCalledWith(PROJECT_THREAD);
    await userEvent.click(
      canvas.getAllByRole("button", { name: "Audit the auth flow" })[0],
    );
    await expect(onOpenSubAgent).toHaveBeenCalledWith(
      SUB_AGENT,
      "Audit the auth flow",
    );
    // Its job by the handle the call gave.
    await expect(canvas.getByText("Messaged sub-agent")).toBeVisible();
    await expect(
      canvas.getAllByRole("button", { name: "Audit the auth flow" }),
    ).toHaveLength(3);
    const chips = canvas.getAllByRole("button", {
      name: /Task 12 · Fix the login redirect/,
    });
    await userEvent.click(chips[chips.length - 1]);
    await expect(onOpenThread).toHaveBeenCalledWith(TASK_THREAD);
    const [toggle] = canvas.getAllByRole("button", { name: "Show message" });
    toggle.focus();
    await userEvent.keyboard("{Enter}");
    await expect(
      canvas.getByText("Please pick up the redirect bug."),
    ).toBeVisible();
  },
};

// With no surface the names are plain text and nothing is a dead control.
export const NoSurface: Story = {
  args: { entries: betweenThreads, surface: undefined },
  play: async ({ canvas }) => {
    await expect(canvas.getAllByText("Audit the auth flow")[0]).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Audit the auth flow" }),
    ).toBeNull();
  },
};

// A `ThreadState` built from the backend's own events, as the demo player
// builds it, drives the transcript with nothing else.
const events: ThreadEvent[] = [
  { type: "thinking", payload: "Let me look." },
  {
    type: "tool_call",
    payload: {
      id: "e1",
      name: "read_file",
      arguments: { path: "README.md" },
      kind: null,
      locations: [],
    },
  },
  { type: "tool_result", payload: { id: "e1", result: "# ai-leash" } },
  { type: "chunk", payload: "It's a **leash**" },
  { type: "chunk", payload: " for agents." },
  { type: "done", payload: null },
];
const played = events.reduce(
  (state, event) => applyThreadEvent(state, event, NOW),
  {
    ...EMPTY_THREAD_STATE,
    entries: [userEntry("What is this?", NOW - 5000)] as PanelEntry[],
  },
);

export const FromThreadState: Story = {
  args: { entries: played.entries, surface: undefined },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("What is this?")).toBeVisible();
    await expect(canvas.getByText(/for agents\./)).toBeVisible();
  },
};

export const WithAttachments: Story = {
  args: {
    entries: [
      {
        ...userEntry("/review this", NOW, [
          attachment({}),
          attachment({ id: "log", name: "build.log", truncated: true }),
        ]),
      },
      { kind: "compaction", summary: "We fixed the redirect.", time: NOW },
    ],
    commands: [{ name: "review", description: "Review", hint: null }],
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getAllByText(/build\.log/)[0]).toBeVisible();
    canvas.getByRole("button", { name: /Show/ }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("We fixed the redirect.")).toBeVisible();
  },
};

// A side thread's narrow column.
export const Compact: Story = { args: { isCompact: true } };

// Only the rows near the view are rendered; Home still reaches the first
// message (scrolled to, then focused).
export const LongTranscript: Story = {
  args: {
    entries: Array.from({ length: 200 }, () => thread).flat(),
  },
  play: async ({ canvasElement, userEvent }) => {
    const rows = () =>
      canvasElement.querySelectorAll<HTMLElement>("[data-transcript-row]");
    await waitFor(() => expect(tabStops(canvasElement)).toHaveLength(1));
    const [latest] = tabStops(canvasElement);
    await expect(rows()[0]).not.toHaveAttribute("data-transcript-row", "0");
    (latest as HTMLElement).focus();
    await userEvent.keyboard("{Home}");
    // happy-dom scrolls without a `scroll` event; the virtualizer reads the
    // new position from one.
    const viewport = canvasElement.querySelector('[aria-label="Transcript"]');
    viewport?.dispatchEvent(new Event("scroll"));
    await waitFor(() =>
      expect(focused(canvasElement)).toHaveAttribute(
        "data-transcript-row",
        "0",
      ),
    );
    await userEvent.keyboard("{ArrowDown}");
    await expect(focused(canvasElement)).toBe(rows()[1]);
    await expect(tabStops(canvasElement)).toEqual([rows()[1]]);
  },
};

// Older pages come in above by themselves, and what was opened stays open.
function Paged(props: ThreadTranscriptProps) {
  const [pages, setPages] = useState(1);
  const [isFailing, setIsFailing] = useState(true);
  return (
    <ThreadTranscript
      {...props}
      entries={Array.from({ length: pages }, () => thread).flat()}
      older={{
        count: (pages - 1) * thread.length,
        hasMore: pages < 4,
        isLoading: false,
        error: pages === 3 && isFailing ? "Not connected to laptop." : null,
        onLoad: () => {
          if (pages === 3) setIsFailing(false);
          setPages(pages + 1);
        },
      }}
    />
  );
}

export const OlderPages: Story = {
  render: (args) => <Paged {...args} />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const keys = () =>
      [
        ...canvasElement.querySelectorAll<HTMLElement>("[data-transcript-row]"),
      ].map((row) => Number(row.dataset.transcriptRow));
    // The first two come without asking; the third failed.
    const retry = await canvas.findByRole("button", {
      name: /Couldn't load earlier messages/,
    });
    const last = Math.max(...keys());
    await expect(last).toBeLessThan(thread.length);
    await userEvent.click(retry);
    await waitFor(() => expect(retry).not.toBeInTheDocument());
    await expect(Math.max(...keys())).toBe(last);
  },
};

export const LoadFailed: Story = {
  args: {
    entries: [],
    historyError: "The database is locked",
    onReloadHistory: fn(),
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onReloadHistory).toHaveBeenCalled();
  },
};

const askedAbout = {
  questions: [
    {
      question: "Which chart should the summary open on?",
      header: "Chart",
      options: [{ label: "Bars" }, { label: "Line" }],
    },
  ],
};

// An agent's question says what was asked, and opens on the answer. One whose
// result can't be read shows as any other call does.
export const AnsweredQuestion: Story = {
  args: {
    sending: true,
    entries: [
      {
        kind: "text",
        role: "user",
        content: "Add a summary page.",
        time: NOW - 60_000,
      },
      {
        kind: "tool",
        callId: "q1",
        name: "Ask you a question",
        args: askedAbout,
        result:
          'Your questions have been answered: "Which chart should the summary open on?"="Bars". You can now continue with these answers in mind.',
      },
      {
        kind: "tool",
        callId: "q2",
        name: "Ask you a question",
        args: askedAbout,
        result: "Something this version doesn't know.",
      },
    ],
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByText("Earlier steps"));
    const row = canvas.getByRole("button", { name: /Asked you a question/ });
    await expect(row).toHaveTextContent(
      "Which chart should the summary open on?",
    );
    row.focus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Bars")).toBeVisible();

    const raw = canvas.getByRole("button", { name: /Ask you a question/ });
    raw.focus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Input")).toBeVisible();
    await expect(
      canvas.getByText("Something this version doesn't know."),
    ).toBeVisible();
  },
};

// One rhythm down the transcript, whatever the lines are, to look at: every turn
// 16px from the next, a turn's parts 8px apart, a reply's footer 4px under it,
// and each one-line row as tall as a tool row (24px).
const playSpacing: Story["play"] = async ({ canvasElement }) => {
  // What set off a turn the agent started goes with that turn.
  const own = Array.from(
    canvasElement.querySelectorAll<HTMLElement>("[data-transcript-row]"),
  ).find((row) => row.textContent?.includes("Background task completed"));
  await expect(own).toHaveTextContent("All green.");
  await expect(own).not.toHaveTextContent("Started it in the background.");
};

export const Spacing: Story = {
  args: { entries: mixed, sending: true },
  play: playSpacing,
};

export const SpacingCompact: Story = {
  args: { entries: mixed, sending: true, isCompact: true },
  play: playSpacing,
};
