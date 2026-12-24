// The made-up project the scenes are set in: its threads, epics, Actions,
// branches and the models it could run. A scenario holds what happens in a
// thread; this is what's around it. All of it is public: never real data.

import type {
  ActionSummary,
  Epic,
  GitBranch,
  GitWorktree,
  ThreadSummary,
} from "@ai-leash/core/types";
import type { PickerOption } from "@ai-leash/ui/composer";
import { type StaticThread, staticThreads } from "@ai-leash/ui/thread";
import { EPOCH } from "../playback/scenes";

export const PROJECT = "studio";
export const ROOT = "/home/you/studio";
export const PROJECT_THREAD = "studio-project";

const EPOCH_SECONDS = EPOCH / 1000;

function thread(
  id: string,
  title: string,
  repliedMinutesAgo: number,
  more: Partial<ThreadSummary> = {},
): ThreadSummary {
  const at = EPOCH_SECONDS - repliedMinutesAgo * 60;
  return {
    id,
    projectId: PROJECT,
    projectRoot: ROOT,
    title,
    updatedAt: at,
    lastReplyAt: at,
    done: false,
    worktreePath: null,
    backend: null,
    model: null,
    effort: null,
    agentMode: null,
    permissionMode: null,
    role: null,
    taskId: null,
    taskNumber: null,
    ...more,
  };
}

function taskThread(
  number: number,
  title: string,
  repliedMinutesAgo: number,
  branch: string,
  more: Partial<ThreadSummary> = {},
) {
  return thread(`task-${number}`, title, repliedMinutesAgo, {
    taskId: `t${number}`,
    taskNumber: number,
    worktreePath: `${ROOT}.worktrees/${branch}`,
    ...more,
  });
}

// The nav panel's rows, in its order.
export const THREADS: readonly ThreadSummary[] = [
  thread("b71e04d8-5c2a-4f1e-9d36-0a8c7e52f914", "Autosave in the editor", 2, {
    backend: "copilot",
  }),
  taskThread(1, "Polish the welcome flow", 2, "welcome-flow"),
  taskThread(2, "Review onboarding accessibility", 9, "onboarding-a11y"),
  thread("3f9c2a71-8d04-4b6e-a1f5-6e2b90c7d483", "How drafts should save", 14, {
    backend: "claude",
  }),
  thread("suggest", "Better project search", 1, { backend: "claude" }),
  thread("release", "Prepare the release checklist", 26),
  thread(
    "e05d83b6-27f1-4a9c-8b40-d91c3f6a2e75",
    "Design the empty Projects page",
    48,
    { backend: "claude" },
  ),
  thread("recent", "Sort projects by last opened", 55, { backend: "claude" }),
  thread("explore", "Explore the codebase", 190),
];
// Threads a scene starts: listed there from their first message on.
export const STARTED_THREADS: readonly ThreadSummary[] = [
  taskThread(4, "Add keyboard shortcuts", 0, "keyboard-shortcuts"),
];
export const LOOSE_THREADS: readonly ThreadSummary[] = [
  thread("compare", "Compare agent workflows", 60 * 22, {
    projectId: null,
    projectRoot: null,
  }),
  thread("weekend", "Ideas for a weekend project", 60 * 49, {
    projectId: null,
    projectRoot: null,
  }),
];
export const DONE_THREADS: readonly ThreadSummary[] = [
  taskThread(7, "Choose the type scale", 60 * 27, "type-scale", {
    done: true,
    worktreePath: null,
  }),
];

export function threadById(id: string): ThreadSummary | undefined {
  return [
    ...THREADS,
    ...STARTED_THREADS,
    ...LOOSE_THREADS,
    ...DONE_THREADS,
  ].find((t) => t.id === id);
}

// Where a thread runs, and the branch checked out there.
export function checkoutOf(threadId: string): { path: string; branch: string } {
  const worktree = threadById(threadId)?.worktreePath;
  const branch = worktree?.split("/").pop();
  return worktree && branch
    ? { path: worktree, branch }
    : { path: ROOT, branch: "main" };
}

export const WORKTREES: GitWorktree[] = [
  { path: ROOT, branch: "main", isPrimary: true },
  ...[...THREADS, ...STARTED_THREADS].flatMap((t) =>
    t.worktreePath
      ? [
          {
            path: t.worktreePath,
            branch: checkoutOf(t.id).branch,
            isPrimary: false,
          },
        ]
      : [],
  ),
];

export function branchesFor(current: string): GitBranch[] {
  return WORKTREES.map(({ branch }) => ({
    name: branch ?? "",
    isCurrent: branch === current,
  }));
}

// How a transcript names the other threads. Made once: it's a component.
const NAMED_THREADS: readonly StaticThread[] = [
  { id: PROJECT_THREAD, label: "Project thread", recipient: "project" },
  {
    id: "task-1",
    label: "Task 1 · Polish the welcome flow",
    recipient: "task 1",
  },
  {
    id: "task-2",
    label: "Task 2 · Review onboarding accessibility",
    recipient: "task 2",
  },
  {
    id: "b71e04d8-5c2a-4f1e-9d36-0a8c7e52f914",
    label: "Autosave in the editor",
    recipient: "b71e04d8",
  },
  {
    id: "3f9c2a71-8d04-4b6e-a1f5-6e2b90c7d483",
    label: "How drafts should save",
    recipient: "3f9c2a71",
  },
  {
    id: "task-4",
    label: "Task 4 · Add keyboard shortcuts",
    recipient: "task 4",
  },
  { id: "sub-a11y", label: "Accessibility review", subAgentOf: "Task 1" },
];
export const ResolveThread = staticThreads(NAMED_THREADS);

function epic(id: string, title: string, color: string, position: number) {
  return {
    id,
    projectId: PROJECT,
    title,
    description: "",
    color,
    position,
    archived: false,
    createdAt: EPOCH_SECONDS,
    updatedAt: EPOCH_SECONDS,
  } satisfies Epic;
}

export const EPICS: Epic[] = [
  epic("onboarding", "Onboarding", "#14b8a6", 1024),
  epic("release", "First release", "#a855f7", 2048),
];

function action(id: string, name: string, command: string): ActionSummary {
  return {
    id,
    name,
    command,
    running: false,
    startedAt: null,
    ptyId: null,
    runId: null,
    status: null,
    exitCode: null,
    endedAt: null,
    lastRun: false,
  };
}

export const ACTIONS: readonly ActionSummary[] = [
  action("dev", "Dev server", "pnpm dev"),
  action("test", "Tests", "pnpm test"),
  action("build", "Build", "pnpm build"),
];

const model = (label: string, section: string): PickerOption => ({
  key: label,
  label,
  subtitle: section,
  section,
});

export const MODELS: PickerOption[] = [
  model("qwen3-coder:30b", "Ollama"),
  model("gpt-oss:20b", "Ollama"),
  model("Claude Code", "Claude Code"),
  model("GitHub Copilot", "GitHub Copilot"),
  model("Antigravity", "Antigravity"),
];
