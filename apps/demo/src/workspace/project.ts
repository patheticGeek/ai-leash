// The made-up project the scenes are set in: its threads, epics, Actions,
// branches and the models it could run. A scenario holds what happens in a
// thread; this is what's around it. All of it is public: never real data.

import type { DemoTab } from "@ai-leash/core/demo";
import { mentionResolver, type ResolveMention } from "@ai-leash/core/text";
import type {
  Action,
  BoardEpic,
  GitBranch,
  GitWorktree,
  Thread,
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
  more: Partial<Thread> = {},
): Thread {
  const at = EPOCH_SECONDS - repliedMinutesAgo * 60;
  return {
    id,
    projectId: PROJECT,
    title,
    state: "idle",
    updatedAt: at,
    lastReplyAt: at,
    ...more,
  };
}

function taskThread(
  number: number,
  title: string,
  repliedMinutesAgo: number,
  branch: string,
  more: Partial<Thread> = {},
) {
  return thread(`task-${number}`, title, repliedMinutesAgo, {
    taskId: `t${number}`,
    taskNumber: number,
    worktreePath: `${ROOT}.worktrees/${branch}`,
    ...more,
  });
}

// The nav panel's rows, in its order.
export const THREADS: readonly Thread[] = [
  thread("b71e04d8-5c2a-4f1e-9d36-0a8c7e52f914", "Autosave in the editor", 2, {
    pick: { agent: "copilot" },
  }),
  taskThread(1, "Polish the welcome flow", 2, "welcome-flow"),
  taskThread(2, "Review onboarding accessibility", 9, "onboarding-a11y"),
  thread("3f9c2a71-8d04-4b6e-a1f5-6e2b90c7d483", "How drafts should save", 14, {
    pick: { agent: "claude" },
  }),
  thread("suggest", "Better project search", 1, { pick: { agent: "claude" } }),
  thread("release", "Prepare the release checklist", 26),
  thread(
    "e05d83b6-27f1-4a9c-8b40-d91c3f6a2e75",
    "Design the empty Projects page",
    48,
    { pick: { agent: "claude" } },
  ),
  thread("recent", "Sort projects by last opened", 55, {
    pick: { agent: "claude" },
  }),
  thread("explore", "Explore the codebase", 190),
];
// Threads a scene starts: listed there from their first message on.
export const STARTED_THREADS: readonly Thread[] = [
  taskThread(4, "Add keyboard shortcuts", 0, "keyboard-shortcuts"),
];
export const LOOSE_THREADS: readonly Thread[] = [
  thread("compare", "Compare agent workflows", 60 * 22, {
    projectId: undefined,
  }),
  thread("weekend", "Ideas for a weekend project", 60 * 49, {
    projectId: undefined,
  }),
];
export const DONE_THREADS: readonly Thread[] = [
  taskThread(7, "Choose the type scale", 60 * 27, "type-scale", {
    isDone: true,
    worktreePath: undefined,
  }),
];

export function threadById(id: string): Thread | undefined {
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
    label: "Polish the welcome flow",
    recipient: "task 1",
  },
  {
    id: "task-2",
    label: "Review onboarding accessibility",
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
    label: "Add keyboard shortcuts",
    recipient: "task 4",
  },
  { id: "sub-a11y", label: "Accessibility review", subAgentOf: "Task 1" },
];
export const ResolveThread = staticThreads(NAMED_THREADS);
// What the chips of the message box name: the same threads, and the scene's
// terminals and Browser tabs. What names nothing stays text, so a token the
// script is still typing isn't shown as closed.
export function mentionLookup(tabs: readonly DemoTab[]): ResolveMention {
  const resolve = mentionResolver({
    thread: (handle) => NAMED_THREADS.find((t) => t.id.startsWith(handle)),
    tabs,
    shells: [],
    background: [],
    actions: [],
    folder: () => undefined,
  });
  return (ref) => {
    const chip = resolve(ref);
    return chip?.state ? null : chip;
  };
}

export const EPICS: BoardEpic[] = [
  { id: "onboarding", title: "Onboarding", color: "#14b8a6" },
  { id: "release", title: "First release", color: "#a855f7" },
];

export const ACTIONS: readonly Action[] = [
  { id: "dev", name: "Dev server", command: "pnpm dev" },
  { id: "test", name: "Tests", command: "pnpm test" },
  { id: "build", name: "Build", command: "pnpm build" },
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
