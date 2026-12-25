import type { HostComment, HostDiff, QueueItem } from "@ai-leash/core/host";
import type {
  AgentModels,
  AnswerablePrompt,
  ComposeOptions,
  RemoteProject,
  RemoteThread,
} from "@ai-leash/core/remote";
import type { QuotaSnapshot } from "@ai-leash/core/types";
import { VStack } from "@astryxdesign/core/Stack";
import type { Decorator } from "@storybook/react-vite";
import { useState } from "react";
import { fn } from "storybook/test";
import { createStaticUiHost, UiHostProvider } from "../host";
import type { MobileComputer, MobileConnection } from "./computers";
import type { OnSheetChange } from "./PhoneSheet";
import type { TaskAgentPicks } from "./TaskAgent";
import type { ThreadActionsProps } from "./ThreadActions";

const NOW = Date.UTC(2026, 0, 12, 15, 30);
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

export const projects: RemoteProject[] = [
  { id: "studio", name: "studio", lastOpenedAt: NOW_SECONDS - 600 },
  { id: "blog", name: "blog", lastOpenedAt: NOW_SECONDS - 60 },
];

export const threads: RemoteThread[] = [
  {
    id: "tests",
    title: "Fix the flaky upload test",
    projectId: "studio",
    projectName: "studio",
    taskNumber: null,
    state: "finished",
    runningSince: null,
    lastReplyAt: NOW_SECONDS - 7200,
    updatedAt: NOW_SECONDS - 7200,
  },
  {
    id: "search",
    title: "Add search to the gallery",
    projectId: "studio",
    projectName: "studio",
    taskNumber: null,
    state: "running",
    runningSince: NOW_SECONDS - 95,
    lastReplyAt: null,
    updatedAt: NOW_SECONDS - 95,
  },
  {
    id: "checkout",
    title: "Speed up the checkout page",
    projectId: "studio",
    projectName: "studio",
    taskNumber: 12,
    state: "running",
    runningSince: NOW_SECONDS - 300,
    lastReplyAt: NOW_SECONDS - 600,
    updatedAt: NOW_SECONDS - 300,
  },
];

// Its turn is over, its sub-agent isn't.
export const feed: RemoteThread = {
  id: "feed",
  title: "Add an RSS feed",
  projectId: "blog",
  projectName: "blog",
  taskNumber: null,
  state: "finished",
  runningSince: null,
  lastReplyAt: NOW_SECONDS - 180,
  updatedAt: NOW_SECONDS - 180,
  runningSubAgents: 1,
};

export const loose: RemoteThread = {
  id: "loose",
  title: "Which image format is smallest?",
  projectId: null,
  projectName: null,
  taskNumber: null,
  state: "idle",
  runningSince: null,
  lastReplyAt: NOW_SECONDS - 86_400,
  updatedAt: NOW_SECONDS - 86_400,
};

// One more than the Done group shows at first, the latest first.
export const done: RemoteThread[] = [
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
export const board: RemoteThread = {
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

export const options: ComposeOptions = {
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

export const models: AgentModels[] = [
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

const inHours = (hours: number) =>
  new Date(NOW + hours * 3_600_000).toISOString();

export const quotas: QuotaSnapshot[] = [
  {
    agentId: "claude",
    agentLabel: "Claude Code",
    receivedAt: NOW - 60_000,
    pools: [
      {
        poolId: "plan",
        label: "Plan",
        meters: [
          {
            meterId: "session",
            window: "PT5H",
            usedPercent: 100,
            status: "exceeded",
            resetsAt: inHours(1),
            primary: true,
          },
          {
            meterId: "week",
            window: "P7D",
            usedPercent: 42,
            resetsAt: inHours(72),
            primary: true,
          },
        ],
      },
    ],
  },
  {
    agentId: "codex",
    agentLabel: "Codex",
    receivedAt: NOW - 3_600_000,
    pools: [
      {
        poolId: "credits",
        label: "Credits",
        meters: [
          {
            meterId: "credits",
            label: "Credits",
            used: 12.4,
            limit: 50,
            unit: "USD",
            primary: true,
          },
        ],
      },
    ],
  },
];

export const queue: QueueItem[] = [
  { id: 7, text: "Then run the tests", attachments: [], error: null },
  { id: 8, text: "And open a PR", attachments: [], error: null },
];

/** All of them, for a phone that may read and write. */
const changed = {
  origPath: null,
  isBinary: false,
  isTooLarge: false,
  staging: "unstaged" as const,
  hunks: [],
};

export const diff: HostDiff = {
  base: null,
  files: [
    {
      ...changed,
      path: "src/middleware.ts",
      change: "modified",
      additions: 3,
      deletions: 1,
      version: "1",
      hunks: [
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
    },
    {
      ...changed,
      path: "src/auth/session.ts",
      change: "added",
      additions: 28,
      deletions: 0,
      version: "1",
      hunks: [{ header: "@@ -0,0 +1 @@", text: "+export const TTL = 60;" }],
    },
    {
      ...changed,
      path: "logo.png",
      change: "deleted",
      additions: 0,
      deletions: 0,
      isBinary: true,
      version: "1",
    },
  ],
};

export const comments: HostComment[] = [
  {
    id: "c1",
    path: "src/middleware.ts",
    startLine: 10,
    endLine: 11,
    snippet: "",
    body: "Keep the query string too, not just the path.",
    createdAt: NOW - 60_000,
    anchor: { startLine: 10, endLine: 11, outdated: false },
  },
  {
    id: "c2",
    path: "docs/sign-in.md",
    startLine: 3,
    endLine: 3,
    snippet: "Sign in",
    body: "Say where it leads now.",
    createdAt: NOW,
    anchor: { startLine: 3, endLine: 3, outdated: false },
  },
];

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
