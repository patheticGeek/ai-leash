import type { AnswerablePrompt, ListedProject } from "@ai-leash/core/remote";
import type {
  Agent,
  AgentQuota,
  ComposerOptions,
  ListedAgent,
  QueuedMessage,
  ReviewComment,
  ReviewFiles,
  ReviewHunk,
  Thread,
} from "@ai-leash/core/types";
import { VStack } from "@astryxdesign/core/Stack";
import type { Decorator } from "@storybook/react-vite";
import { useState } from "react";
import { fn } from "storybook/test";
import { createStaticUiHost, UiHostProvider } from "../host";
import type { ThreadDefaults } from "./ComputerAgentsScreen";
import type { ComputerPageProps } from "./computerPages";
import type { MobileComputer, MobileConnection } from "./computers";
import type { OnSheetChange } from "./PhoneSheet";
import type { TaskAgentPicks } from "./TaskAgent";
import type { ThreadActionsProps } from "./ThreadActions";

export const NOW = Date.UTC(2026, 0, 12, 15, 30);
const NOW_SECONDS = NOW / 1000;
const host = createStaticUiHost({ now: () => NOW });

/** A phone's screen, and a clock that stands still. */
export const phone: Decorator = (Story) => (
  <UiHostProvider host={host}>
    <VStack width={390} height={780}>
      <Story />
    </VStack>
  </UiHostProvider>
);

/** Which sheet is open, as the app keeps it: one opened from another is a page
 * over it, and closing that goes back. */
export function useSheets<S extends string>(
  first: S | null,
  onChange?: OnSheetChange<S>,
): [S | null, OnSheetChange<S>] {
  const [sheets, setSheets] = useState<S[]>(first ? [first] : []);
  return [
    sheets[sheets.length - 1] ?? null,
    (...change) => {
      const [sheet, isAll] = change;
      onChange?.(...change);
      setSheets((open) =>
        sheet ? [...open, sheet] : isAll ? [] : open.slice(0, -1),
      );
    },
  ];
}

/** A row by its label, which is what it's called and what's picked. */
export function rowOf(
  scope: { getAllByRole: (role: "option") => HTMLElement[] },
  label: string,
): HTMLElement {
  const rows = scope.getAllByRole("option");
  const found = rows.find((row) => row.dataset.rowLabel === label);
  if (!found) {
    throw new Error(
      `no row “${label}” in ${rows.map((r) => r.dataset.rowLabel).join(", ")}`,
    );
  }
  return found;
}

export const connection: MobileConnection = {
  phase: "connected",
  hostName: "studio-laptop",
};

export const laptop: MobileComputer = {
  id: "laptop",
  connection,
  waiting: 1,
  isTakeoverOn: true,
};

export const attic: MobileComputer = {
  id: "attic",
  connection: { phase: "retrying", hostName: "attic-server" },
  waiting: 2,
  isTakeoverOn: false,
};

export const projects: ListedProject[] = [
  { id: "studio", name: "studio", lastOpenedAt: NOW_SECONDS - 600 },
  { id: "blog", name: "blog", lastOpenedAt: NOW_SECONDS - 60 },
];

export const threads: Thread[] = [
  {
    id: "tests",
    title: "Fix the flaky upload test",
    projectId: "studio",
    state: "finished",
    lastReplyAt: NOW_SECONDS - 7200,
    updatedAt: NOW_SECONDS - 7200,
  },
  {
    id: "search",
    title: "Add search to the gallery",
    projectId: "studio",
    state: "running",
    runningSince: NOW_SECONDS - 95,
    updatedAt: NOW_SECONDS - 95,
  },
  {
    id: "checkout",
    title: "Speed up the checkout page",
    projectId: "studio",
    taskId: "12",
    taskNumber: 12,
    state: "running",
    runningSince: NOW_SECONDS - 300,
    lastReplyAt: NOW_SECONDS - 600,
    updatedAt: NOW_SECONDS - 300,
  },
];

// Its turn is over, its sub-agent isn't.
export const feed: Thread = {
  id: "feed",
  title: "Add an RSS feed",
  projectId: "blog",
  state: "finished",
  lastReplyAt: NOW_SECONDS - 180,
  updatedAt: NOW_SECONDS - 180,
  runningSubAgents: 1,
};

export const loose: Thread = {
  id: "loose",
  title: "Which image format is smallest?",
  state: "idle",
  lastReplyAt: NOW_SECONDS - 86_400,
  updatedAt: NOW_SECONDS - 86_400,
};

// One more than the Done group shows at first, the latest first.
export const done: Thread[] = [
  "Add a dark theme",
  "Rename the cart",
  "Resize old photos",
  "Fix the footer links",
  "Update the readme",
  "Remove the old banner",
].map((title, i) => ({
  ...threads[0],
  id: `done-${i}`,
  title,
  updatedAt: NOW_SECONDS - 100_000 * (i + 1),
  lastReplyAt: NOW_SECONDS - 100_000 * (i + 1),
  isDone: true,
}));

// The project thread, once somebody wrote in it.
export const board: Thread = {
  ...threads[0],
  id: "board",
  title: "studio board",
  isBoard: true,
};

export const permission: AnswerablePrompt = {
  kind: "permission",
  request: {
    id: "permission",
    threadId: "sub-agent",
    ownerThreadId: "checkout",
    kind: "shell",
    title: "Run shell command",
    detail: "pnpm add sharp && pnpm build",
    reason: "The product images are resized on every request.",
  },
};

export const planApproval: AnswerablePrompt = {
  kind: "permission",
  request: {
    id: "plan",
    threadId: "checkout",
    ownerThreadId: null,
    kind: "plan",
    title: "Ready to code?",
    detail: `# Resize the photos once

1. Add \`sharp\` and resize at build time.
2. Serve what fits the screen.
3. Drop the resizing in the request.`,
  },
};

export const question: AnswerablePrompt = {
  kind: "question",
  request: {
    id: "question",
    threadId: "search",
    agentLabel: "Claude Code",
    message: "Where should search results open?",
    schema: {
      type: "object",
      properties: {
        place: {
          type: "string",
          title: "Results",
          oneOf: [
            {
              const: "page",
              title: "A page of their own",
              description: "Has a link you can share.",
              _meta: {
                "sh.pgd.ai-leash": {
                  preview:
                    "/search?q=red\n+--------------------------+\n| red                      |\n+--------------------------+\n [img] [img] [img] [img]",
                },
              },
            },
            {
              const: "overlay",
              title: "Over the gallery",
              description: "Keeps your place while you look.",
              _meta: {
                "sh.pgd.ai-leash": {
                  preview:
                    " [img] [img] [img] [img]\n   +--------------------+\n   | red                |\n   | [img] [img] [img]  |\n   +--------------------+",
                },
              },
            },
          ],
        },
      },
      required: ["place"],
    },
  },
};

export const options: ComposerOptions = {
  agent: { id: "claude", name: "Claude Code" },
  model: "opus",
  modelName: "Opus",
  effort: {
    value: "high",
    options: [
      { value: "low", name: "Low" },
      { value: "medium", name: "Medium" },
      { value: "high", name: "High" },
      { value: "max", name: "Max" },
    ],
  },
  permission: "auto_review",
  commands: [
    { name: "review", description: "Review a pull request", hint: "number" },
  ],
};

export const models: Agent[] = [
  {
    id: "claude",
    name: "Claude Code",
    models: [
      { value: "opus", name: "Opus", description: "For the hardest work" },
      { value: "sonnet", name: "Sonnet", description: "Quicker" },
    ],
  },
  { id: "codex", name: "Codex", models: [] },
  { id: "server", name: "My server", models: [], takesAnyModel: true },
  { id: "cursor", name: "Cursor", models: [], unavailable: "Install it." },
];

/** For a task that has its effort set, the rest as in Settings. */
export const picks: TaskAgentPicks = {
  agent: { effort: "high" },
  options,
  error: null,
  onReload: fn(),
  onPick: fn(),
  onReset: fn(),
  models,
  modelsError: null,
  onReloadModels: fn(),
};

const inHours = (hours: number) => NOW / 1000 + hours * 3600;

export const quotas: AgentQuota[] = [
  {
    agent: { id: "claude", name: "Claude Code" },
    asOf: NOW / 1000 - 60,
    pools: [
      {
        id: "plan",
        label: "Plan",
        meters: [
          {
            id: "session",
            window: "PT5H",
            usedPercent: 100,
            status: "exceeded",
            resetsAt: inHours(1),
            isPrimary: true,
          },
          {
            id: "week",
            window: "P7D",
            usedPercent: 42,
            resetsAt: inHours(72),
            isPrimary: true,
          },
        ],
      },
    ],
  },
  {
    agent: { id: "codex", name: "Codex" },
    asOf: NOW / 1000 - 3600,
    pools: [
      {
        id: "credits",
        label: "Credits",
        meters: [
          {
            id: "credits",
            label: "Credits",
            used: 12.4,
            limit: 50,
            unit: "USD",
            isPrimary: true,
          },
        ],
      },
    ],
  },
];

export const queue: QueuedMessage[] = [
  { id: 7, text: "Then run the tests" },
  { id: 8, text: "And open a PR" },
];

const changed = { staging: "unstaged" as const, version: "1" };

export const diff: ReviewFiles = {
  files: [
    {
      ...changed,
      path: "src/middleware.ts",
      change: "modified",
      additions: 3,
      deletions: 1,
    },
    {
      ...changed,
      path: "src/auth/session.ts",
      change: "added",
      additions: 28,
      deletions: 0,
    },
    {
      ...changed,
      path: "logo.png",
      change: "deleted",
      additions: 0,
      deletions: 0,
      isBinary: true,
    },
  ],
};

/** The lines of the files that have any, by path. */
export const diffHunks: Record<string, ReviewHunk[]> = {
  "src/middleware.ts": [
    {
      header: "@@ -9,4 +9,6 @@",
      text: [
        " export function middleware(req: Request) {",
        "-  if (!req.session) return toLogin();",
        "+  const next = req.nextUrl.pathname;",
        '+  if (!req.session && !PUBLIC.has(next)) return toLogin(next, { reason: "signed-out" });',
        "+",
        "   return proceed(req);",
        " }",
      ].join("\n"),
    },
  ],
  "src/auth/session.ts": [
    { header: "@@ -0,0 +1 @@", text: "+export const TTL = 60;" },
  ],
};

export const comments: ReviewComment[] = [
  {
    id: "c1",
    path: "src/middleware.ts",
    startLine: 10,
    endLine: 11,
    snippet: "",
    body: "Keep the query string too, not just the path.",
    createdAtMs: NOW - 60_000,
    anchor: { startLine: 10, endLine: 11 },
  },
  {
    id: "c2",
    path: "docs/sign-in.md",
    startLine: 3,
    endLine: 3,
    snippet: "Sign in",
    body: "Say where it leads now.",
    createdAtMs: NOW,
    anchor: { startLine: 3, endLine: 3 },
  },
];

/** All of them, for a phone that may read and write. */
export const actions: ThreadActionsProps = {
  isWorking: false,
  losesWork: null,
  error: null,
  onRename: fn(),
  onOpenSideThread: fn(),
  onChangeAgent: fn(),
  onClear: fn(),
  onCompact: fn(),
  onDoneChange: fn(),
  onForgetLimit: fn(),
  onConfirmFinish: fn(),
  onDelete: fn(),
};

// A computer's agents as they're listed to a phone.
export const listedAgents: ListedAgent[] = [
  { id: "claude", name: "Claude Code", kind: "acp", isBuiltin: true },
  {
    id: "copilot",
    name: "GitHub Copilot",
    kind: "acp",
    isBuiltin: true,
    unavailable: "Install the Copilot CLI to use it",
  },
  { id: "codex", name: "Codex", kind: "acp" },
  { id: "old", name: "Old server", kind: "acp", isTurnedOff: true },
  { id: "server", name: "My server", kind: "openai_compatible" },
  { id: "ollama", name: "Local Ollama", kind: "ollama" },
];

export const threadDefaults: ThreadDefaults = {
  sideThreads: {},
  projectThreads: { agent: "claude", model: "opus" },
  taskThreads: { permission: "full_access" },
};

/** What's the same of every page of the laptop's settings. */
export const computerPage: ComputerPageProps = {
  connection,
  onRetry: fn(),
  onConnect: fn(),
  onDismissError: fn(),
  onBack: fn(),
};
