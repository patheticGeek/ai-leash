import {
  applyThreadEvents,
  EMPTY_THREAD_STATE,
  openedThread,
  type PanelEntry,
} from "@ai-leash/core/transcript";
import type { ThreadEvent } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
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
  named,
  PLAN_TEXT,
  PROJECT_THREAD,
  running,
  SUB_AGENT,
  surface,
  TASK_THREAD,
  thread,
  type Unnamed,
} from "./storyFixtures";
import ThreadTranscript, {
  type ThreadTranscriptProps,
} from "./ThreadTranscript";
import type { ResolveTabMentionProps } from "./threadSurface";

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
      ...named("more", [
        {
          kind: "text",
          role: "user",
          content: "Mock it up.",
          time: NOW - 60_000,
        },
        {
          kind: "tool",
          name: "write_file",
          args: { path: "mockups/login.html" },
          result: "Wrote mockups/login.html",
        },
        {
          kind: "plan",
          plan: { kind: "text", text: PLAN_TEXT, approval: "pending" },
        },
      ]),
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

const EDITS_PATCH = `diff --git a/src/login.css b/src/login.css
--- a/src/login.css
+++ b/src/login.css
@@ -1,3 +1,3 @@
 .login {
-  color: red;
+  color: teal;
 }
diff --git a/NOTES.md b/NOTES.md
new file mode 100644
--- /dev/null
+++ b/NOTES.md
@@ -0,0 +1 @@
+Mocked up.
`;

// Edits show as a diff per file, not as what the call was given.
export const Edits: Story = {
  args: {
    collapseFinishedTurns: false,
    entries: named("edits", [
      {
        kind: "tool",
        name: "edit_files",
        args: {
          edits: [
            { path: "src/login.css", old_text: "red", new_text: "teal" },
            { path: "NOTES.md", action: "create", new_text: "Mocked up.\n" },
          ],
        },
        result: "Edited src/login.css: 1 edit, +1 -1 at line 2",
        diff: EDITS_PATCH,
      },
    ]),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /2 files/ }));
    await expect(canvas.getByText("src/login.css")).toBeVisible();
    await expect(canvas.getByText("NOTES.md (new)")).toBeVisible();
    await expect(canvas.queryByText("Input")).toBeNull();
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
      ...named("more", [
        {
          kind: "agent_switch",
          change: {
            from: { agent: "GitHub Copilot", model: "Auto" },
            to: { agent: "Antigravity" },
            handoff: "handed_off",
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
      ]),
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
      ...named("more", [
        {
          kind: "tool",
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
          (command): Unnamed => ({
            kind: "tool",
            name: "run_shell_command",
            args: { command },
          }),
        ),
      ]),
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
      ...named("more", [
        ...["ls", "Lint next.", "pnpm lint", "pnpm test"].map(
          (step, i): Unnamed =>
            i === 1
              ? {
                  kind: "text",
                  role: "assistant",
                  content: step,
                  time: NOW - 40_000,
                }
              : {
                  kind: "tool",
                  name: "run_shell_command",
                  args: { command: step },
                  result: i === 3 ? undefined : "ok",
                },
        ),
      ]),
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

const onShowBrowser = fn();

// The user has the agent's page: the call that wants it says what it waits for.
export const BrowserIsTaken: Story = {
  args: {
    collapseFinishedTurns: false,
    sending: true,
    surface: { ...surface, browser: { onShow: onShowBrowser, isTaken: true } },
    entries: named("browser", [
      { kind: "text", role: "user", content: "Try the form.", time: NOW },
      {
        kind: "tool",
        name: "mcp__ai-leash__browser_navigate",
        args: { url: "http://localhost:3000" },
        result: "Opened",
      },
      {
        kind: "tool",
        name: "browser_click",
        args: { element: "Save", target: "e12" },
      },
    ]),
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await expect(
      await canvas.findByText("Waiting for you to hand back"),
    ).toBeVisible();
    await userEvent.click(
      canvas.getAllByRole("button", { name: "Show the browser" })[0],
    );
    await expect(onShowBrowser).toHaveBeenCalled();
    await expect(canvasElement).toBeInTheDocument();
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
      name: /Fix the login redirect/,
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

// A `ThreadState` built from the host's own events drives the transcript with
// nothing else.
const at = NOW / 1000 - 4;
const lookId = { messageId: 2, part: 0 };
const replyId = { messageId: 2, part: 1 };
const look = { name: "read_file", arguments: { path: "README.md" } };
const events: ThreadEvent[] = [
  { type: "item", item: { type: "tool", id: lookId, at, call: look } },
  {
    type: "item",
    item: { type: "tool", id: lookId, at, call: look, result: "# ai-leash" },
  },
  {
    type: "item",
    item: { type: "reply", id: replyId, at, text: "It's a **leash**" },
  },
  { type: "text", itemId: replyId, at: 16, text: " for agents." },
];
const opened = openedThread(EMPTY_THREAD_STATE, {
  items: [
    { type: "user", id: { messageId: 1, part: 0 }, at, text: "What is this?" },
  ],
  info: {},
});
const played = applyThreadEvents(opened, events) ?? opened;

export const FromThreadState: Story = {
  args: { entries: played.entries, surface: undefined },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("What is this?")).toBeVisible();
    await expect(canvas.getByText(/for agents\./)).toBeVisible();
  },
};

export const WithAttachments: Story = {
  args: {
    entries: named("files", [
      {
        kind: "text",
        role: "user",
        content: "/review this",
        attachments: [
          attachment({}),
          attachment({ id: "log", name: "build.log", isTruncated: true }),
        ],
        time: NOW,
      },
      { kind: "compaction", summary: "We fixed the redirect.", time: NOW },
    ]),
    commands: [{ name: "review", description: "Review" }],
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getAllByText(/build\.log/)[0]).toBeVisible();
    canvas.getByRole("button", { name: /Show/ }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("We fixed the redirect.")).toBeVisible();
  },
};

// A terminal and a Browser tab the user mentioned: a chip in place of the
// token, and one under the message for a token that's only inside code.
export const MentionedTabs: Story = {
  args: {
    entries: [
      {
        id: "tabs.0",
        kind: "text",
        role: "user",
        content:
          "Why did @terminal:1a2b3c4d fail? See `@browser:9f8e7d6c`, for @task:5e6f7a8b.",
        time: NOW,
        tasks: [{ handle: "5e6f7a8b", title: "Task 12 · Fix sign-up" }],
        terminals: [{ handle: "1a2b3c4d", title: "Dev server" }],
        browsers: [{ handle: "9f8e7d6c", title: "Sign-up form" }],
      },
    ],
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Dev server")).toBeVisible();
    await expect(canvas.getByText("Task 12 · Fix sign-up")).toBeVisible();
    await expect(canvas.getByText("Sign-up form")).toBeVisible();
    await expect(canvas.queryByText("@terminal:1a2b3c4d")).toBeNull();
    // With no way to look them up, they only name what was mentioned.
    await expect(
      canvas.queryByRole("button", { name: "Dev server" }),
    ).toBeNull();
  },
};

const openTab = fn();

// Looks the mentioned tabs up as an app does: "gone0000" has been closed.
function ResolveTabMention({ mention, children }: ResolveTabMentionProps) {
  const isGone = mention.handle === "gone0000";
  return children({
    isGone,
    onOpen: isGone ? undefined : () => openTab(mention.tab, mention.handle),
  });
}

// A chip opens what it names, by click or Enter; a closed one is no button.
export const OpensMentions: Story = {
  args: {
    entries: [
      {
        id: "tabs.0",
        kind: "text",
        role: "user",
        content:
          "@terminal:1a2b3c4d and @browser:9f8e7d6c on @src/app.ts, not @terminal:gone0000",
        time: NOW,
        mentions: ["src/app.ts"],
        terminals: [
          { handle: "1a2b3c4d", title: "Dev server" },
          { handle: "gone0000", title: "Old shell" },
        ],
        browsers: [{ handle: "9f8e7d6c", title: "Sign-up form" }],
      },
    ],
    surface: { ...surface, ResolveTabMention },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Dev server" }));
    await expect(openTab).toHaveBeenLastCalledWith("terminal", "1a2b3c4d");
    canvas.getByRole("button", { name: "Sign-up form" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(openTab).toHaveBeenLastCalledWith("browser", "9f8e7d6c");
    canvas.getByRole("button", { name: "app.ts" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(openPath).toHaveBeenCalledWith(
      "/repo/src/app.ts",
      undefined,
      undefined,
    );
    await expect(canvas.getByText("Old shell")).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Old shell" }),
    ).toBeNull();
  },
};

export const Compact: Story = { args: { isCompact: true } };

// The fixture's turns over and over, each time with ids of their own.
function turns(from: number, to: number) {
  return Array.from({ length: to - from }, (_, i) =>
    thread.map((entry) => ({ ...entry, id: `${from + i}.${entry.id}` })),
  ).flat();
}

// Only the rows near the view are rendered; Home still reaches the first
// message (scrolled to, then focused).
export const LongTranscript: Story = {
  args: { entries: turns(0, 200) },
  play: async ({ canvasElement, userEvent }) => {
    const rows = () =>
      canvasElement.querySelectorAll<HTMLElement>("[data-transcript-row]");
    await waitFor(() => expect(tabStops(canvasElement)).toHaveLength(1));
    const [latest] = tabStops(canvasElement);
    const first = "0.thread.0";
    await expect(rows()[0]).not.toHaveAttribute("data-transcript-row", first);
    (latest as HTMLElement).focus();
    await userEvent.keyboard("{Home}");
    // happy-dom scrolls without a `scroll` event; the virtualizer reads the
    // new position from one.
    const viewport = canvasElement.querySelector('[aria-label="Transcript"]');
    viewport?.dispatchEvent(new Event("scroll"));
    await waitFor(() =>
      expect(focused(canvasElement)).toHaveAttribute(
        "data-transcript-row",
        first,
      ),
    );
    await userEvent.keyboard("{ArrowDown}");
    await expect(focused(canvasElement)).toBe(rows()[1]);
    await expect(tabStops(canvasElement)).toEqual([rows()[1]]);
  },
};

// Older pages come in above by themselves, and what's there keeps its place.
function Paged(props: ThreadTranscriptProps) {
  const [pages, setPages] = useState(1);
  const [isFailing, setIsFailing] = useState(true);
  return (
    <ThreadTranscript
      {...props}
      entries={turns(4 - pages, 4)}
      older={{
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
    const latest = () =>
      [
        ...canvasElement.querySelectorAll<HTMLElement>("[data-transcript-row]"),
      ].pop();
    // The first two come without asking; the third failed.
    const retry = await canvas.findByRole("button", {
      name: /Couldn't load earlier messages/,
    });
    const before = latest();
    await expect(before).toHaveAttribute(
      "data-transcript-row",
      expect.stringMatching(/^3\./),
    );
    await userEvent.click(retry);
    await waitFor(() => expect(retry).not.toBeInTheDocument());
    // The same element, not one drawn anew.
    await expect(latest()).toBe(before);
  },
};

// A long turn, whose message is on the page before: that one is the latest
// there is, but nobody sent it just now.
function LongTurn(props: ThreadTranscriptProps) {
  const [hasOlder, setHasOlder] = useState(false);
  const [sent, setSent] = useState<PanelEntry[]>([]);
  const page = turns(1, 4).filter((e) => e.kind !== "text");
  return (
    <>
      <ThreadTranscript
        {...props}
        entries={[...(hasOlder ? turns(0, 1) : []), ...page, ...sent]}
        older={{
          hasMore: !hasOlder,
          isLoading: false,
          error: hasOlder ? null : "Not connected to laptop.",
          onLoad: () => setHasOlder(true),
        }}
      />
      <Button
        label="Send"
        onClick={() =>
          setSent(
            named("sent", [
              { kind: "text", role: "user", content: "Go on", time: NOW },
            ]),
          )
        }
      />
    </>
  );
}

export const OlderPageHasLatestMessage: Story = {
  render: (args) => <LongTurn {...args} />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const viewport = canvasElement.querySelector('[aria-label="Transcript"]');
    if (!viewport) throw new Error("no transcript");
    const retry = await canvas.findByRole("button", {
      name: /Couldn't load earlier messages/,
    });
    // Scrolled up. Nothing has a height in a test, so the end is at 0.
    viewport.scrollTop = 300;
    viewport.dispatchEvent(new Event("scroll"));
    await userEvent.click(retry);
    await waitFor(() => expect(retry).not.toBeInTheDocument());
    await expect(viewport.scrollTop).toBeGreaterThan(0);
    // One that's sent is the end's.
    viewport.scrollTop = 300;
    await userEvent.click(canvas.getByRole("button", { name: "Send" }));
    await waitFor(() => {
      const end = viewport.scrollHeight - viewport.clientHeight;
      expect(viewport.scrollTop).toBe(Math.max(0, end));
    });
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
    entries: named("asked", [
      {
        kind: "text",
        role: "user",
        content: "Add a summary page.",
        time: NOW - 60_000,
      },
      {
        kind: "tool",
        name: "Ask you a question",
        args: askedAbout,
        result:
          'Your questions have been answered: "Which chart should the summary open on?"="Bars". You can now continue with these answers in mind.',
      },
      {
        kind: "tool",
        name: "Ask you a question",
        args: askedAbout,
        result: "Something this version doesn't know.",
      },
    ]),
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
