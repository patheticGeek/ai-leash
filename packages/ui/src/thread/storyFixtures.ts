import type { PanelEntry } from "@ai-leash/core/transcript";
import type {
  Attachment,
  PermissionRequestPayload,
  TurnReport,
} from "@ai-leash/core/types";
import { staticThreads, type ThreadSurface } from "./threadSurface";

// Fixture transcripts and what's around them, for this folder's stories.

/** The stories' "now": every time below is before it. */
export const NOW = Date.UTC(2026, 0, 12, 15, 30);
const MINUTE = 60_000;

export const PROJECT_THREAD = "0a11c0de-0000-4000-8000-000000000001";
export const TASK_THREAD = "7a5c0de0-0000-4000-8000-000000000002";
export const SUB_AGENT = "5ab00000-0000-4000-8000-000000000003";

export const surface: ThreadSurface = {
  ResolveThread: staticThreads([
    { id: PROJECT_THREAD, label: "Project thread", recipient: "project" },
    {
      id: TASK_THREAD,
      label: "Task 12 · Fix the login redirect",
      project: "website",
      recipient: "task 12",
    },
  ]),
  subAgents: [
    { id: SUB_AGENT, description: "Audit the auth flow", status: "done" },
  ],
  checkoutPath: "/repo",
  currentPlanText: null,
};

export const PLAN_TEXT = `# Add a Plan tab

Show the agent's plan-mode proposal in the side panel, with Approve and
Reject on it, instead of the composer's permission prompt.

## Steps

1. Carry the permission's kind (\`plan\`) from Rust.
2. Keep each thread's plans in its stream state.
3. Open the Plan tab when a plan arrives for approval.

\`\`\`ts
openPlanTab(threadId);
\`\`\`

## Risks

- A third-party agent may ask without sending its plan: show the request's
  own text then.
`;

/** An entry before `named` gives it its id. */
export type Unnamed = PanelEntry extends infer Entry
  ? Entry extends PanelEntry
    ? Omit<Entry, "id">
    : never
  : never;

/** Entries with an id each, `<turn>.<place>`. */
export function named(turn: string, entries: Unnamed[]): PanelEntry[] {
  return entries.map((entry, i) => ({ ...entry, id: `${turn}.${i}` }));
}

const report: TurnReport = {};

/** Two finished turns: tools and thinking, then the reply. */
export const thread: PanelEntry[] = named("thread", [
  {
    kind: "text",
    role: "user",
    content: "Why does the login page redirect twice? See @src/auth/login.ts",
    mentions: ["src/auth/login.ts"],
    time: NOW - 20 * MINUTE,
    turn: { seconds: 62, report },
  },
  { kind: "thinking", content: "The guard may run twice.", done: true },
  {
    kind: "tool",
    name: "read_file",
    args: { path: "src/auth/login.ts" },
    result: "export function login() {}",
  },
  {
    kind: "tool",
    name: "run_shell_command",
    args: { command: "pnpm test auth" },
    result: "12 passed",
  },
  {
    kind: "text",
    role: "assistant",
    content:
      "The guard runs on both the **route** and the layout, so a signed-out visit redirects twice.\n\n```ts\nif (!session) redirect('/login');\n```\n\nRemoving it from the layout fixes it.",
    time: NOW - 19 * MINUTE,
  },
  {
    kind: "text",
    role: "user",
    content: "Do that, and add a test.",
    time: NOW - 10 * MINUTE,
    turn: { seconds: 48 },
  },
  {
    kind: "tool",
    name: "edit_file",
    args: { path: "src/layout.ts" },
    result: "- if (!session) redirect('/login');",
  },
  {
    kind: "text",
    role: "assistant",
    content: "Done: the layout no longer redirects, and a test covers it.",
    time: NOW - 9 * MINUTE,
  },
]);

/** A turn still running: a command with live output, no reply yet. */
export const running: PanelEntry[] = [
  ...thread,
  ...named("running", [
    {
      kind: "text",
      role: "user",
      content: "Now run the whole suite.",
      time: NOW - 65_000,
    },
    {
      kind: "tool",
      name: "run_shell_command",
      args: { command: "pnpm test" },
      liveOutput: "42 passed so far",
    },
  ]),
];

/** What passes between this thread and others, and its sub-agents. */
export const betweenThreads: PanelEntry[] = named("between", [
  {
    kind: "text",
    role: "user",
    content: "Please pick up the redirect bug.",
    from: PROJECT_THREAD,
    time: NOW - 12 * MINUTE,
  },
  {
    kind: "note",
    from: TASK_THREAD,
    content: "",
    notice: "started",
    time: NOW - 11 * MINUTE,
  },
  {
    kind: "tool",
    name: "send_message",
    args: { to: "Task 12", message: "Are you touching the layout?" },
    result: "Sent",
  },
  {
    kind: "tool",
    name: "spawn_sub_agent",
    args: {
      jobs: [
        {
          description: "Audit the auth flow",
          prompt: "List every redirect in src/auth.",
        },
      ],
    },
    result: "started",
  },
  {
    kind: "tool",
    name: "sub_agent_result",
    args: { sub_thread_id: SUB_AGENT, description: "Audit the auth flow" },
    result: "Three redirects, two of them duplicates.",
  },
  {
    kind: "tool",
    name: "message_sub_agent",
    args: {
      sub_agent: SUB_AGENT.slice(0, 8),
      message: "Which one is safe to drop?",
    },
    result: "Sent",
  },
  {
    kind: "text",
    role: "assistant",
    content: `The audit found the duplicate. @thread:${TASK_THREAD.slice(0, 8)} is fixing the layout.`,
    time: NOW - 5 * MINUTE,
  },
]);

export function attachment(overrides: Partial<Attachment>): Attachment {
  return {
    id: "file",
    kind: "text",
    name: "notes.md",
    mime: "text/markdown",
    size: 2048,
    path: "/data/attachments/notes.md",
    ...overrides,
  };
}

export const shellRequest: PermissionRequestPayload = {
  id: "ask-shell",
  threadId: "story",
  ownerThreadId: null,
  kind: "shell",
  title: "Run shell command",
  detail: "pnpm install && pnpm test",
};

const tool = (command: string, result?: string): Unnamed => ({
  kind: "tool",
  name: "run_shell_command",
  args: { command },
  result,
});
const said = (
  role: "user" | "assistant",
  content: string,
  minutesAgo: number,
): Unnamed => ({
  kind: "text",
  role,
  content,
  time: NOW - minutesAgo * MINUTE,
});

/** Every kind of line next to the others, for the gaps between them: turns
 * the user, another thread, a background result and the agent itself started,
 * then one that's running. */
export const mixed: PanelEntry[] = named("mixed", [
  said("user", "Run the suite.", 40),
  tool("pnpm test", "ok"),
  said("assistant", "Started it in the background.", 39),
  { kind: "status", content: "Background task completed: pnpm test" },
  { kind: "turn_start", time: NOW - 38 * MINUTE },
  tool("cat out.log", "ok"),
  said("assistant", "All green.", 37),
  { kind: "turn_start", time: NOW - 36 * MINUTE },
  said("assistant", "Nothing else is running.", 36),
  said("user", "Thanks.", 35),
  said("assistant", "First.\n\n- One\n- Two", 34),
  { kind: "compaction", time: NOW - 33 * MINUTE },
  ...betweenThreads,
  {
    kind: "tool",
    name: "terminal_exited",
    args: { title: "Dev server" },
    result: "exit code 0",
  },
  said("assistant", "The server stopped.", 4),
  said("user", "And now?", 3),
  tool("ls", "ok"),
  tool("pwd", "ok"),
  said("assistant", "Looking.", 2),
  tool("pnpm lint"),
]);
