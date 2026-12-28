import type { TodoList } from "@ai-leash/core/transcript";
import type {
  GitBranch,
  GitWorktree,
  QueuedMessage,
  SlashCommand,
} from "@ai-leash/core/types";
import type { ComposerToolbarProps } from "./ComposerToolbar";
import type { MentionOption } from "./mentionOption";
import { PERMISSION_LEVEL_OPTIONS } from "./permissionModes";

// What the stories of this folder show.

export const commands: SlashCommand[] = [
  { name: "clear", description: "Start over" },
  { name: "compact", description: "Summarize the thread" },
  { name: "review", description: "Review the diff", hint: "[path]" },
];

export const mentions: MentionOption[] = [
  { kind: "file", path: "src/auth/login.ts", isDir: false },
  { kind: "file", path: "src/auth", isDir: true },
  {
    kind: "thread",
    id: "t1",
    label: "Task 12 · Fix the login redirect",
    isSide: false,
  },
  {
    kind: "thread",
    id: "t2",
    label: "Why does the redirect loop?",
    isSide: true,
  },
  {
    kind: "terminal",
    id: "terminal:5f3a9c12-0000",
    label: "pnpm dev",
    source: "shell",
  },
  { kind: "terminal", id: "8c1d4e77-0000", label: "Test", source: "action" },
  { kind: "browser", id: "browser:b07e2a41-0000", label: "Sign in · Acme" },
];

export const todo: TodoList = {
  planId: "todos",
  items: [
    { text: "Read the permission code", status: "completed" },
    { text: "Add the plan permission kind", status: "completed" },
    {
      text: "Keep each thread's plans in its stream state, rebuilt from the saved transcript on reload",
      status: "in_progress",
    },
    { text: "Pin the to-do list above the composer", status: "pending" },
    { text: "Drop the old popup path", status: "cancelled" },
  ],
};

function queuedMessage(
  id: number,
  text: string,
  error?: string,
): QueuedMessage {
  return { id, text, error };
}

export const queued: QueuedMessage[] = [
  queuedMessage(1, "Then run the tests"),
  queuedMessage(2, "And open a PR", "It's offline"),
];

export const models = [
  {
    key: "claude:sonnet",
    label: "Sonnet",
    subtitle: "Claude Code",
    section: "Claude Code",
  },
  {
    key: "claude:opus",
    label: "Opus",
    subtitle: "Claude Code",
    section: "Claude Code",
  },
  {
    key: "ollama:qwen",
    label: "qwen3-coder",
    subtitle: "localhost:11434",
    section: "Ollama",
  },
];

export const efforts = [
  { value: "low", name: "Low" },
  { value: "medium", name: "Medium" },
  { value: "high", name: "High" },
];

const nothing = () => {};

export const toolbar: ComposerToolbarProps = {
  model: {
    options: models,
    activeKey: "claude:sonnet",
    label: "Sonnet",
    onSelect: nothing,
  },
  effort: { options: efforts, value: "medium", onSelect: nothing },
  permission: {
    options: PERMISSION_LEVEL_OPTIONS,
    value: "ask-first",
    onSelect: nothing,
  },
};

export const branches: GitBranch[] = [
  { name: "main", isCurrent: true },
  { name: "fix/login" },
  { name: "ui/composer" },
];

export const worktrees: GitWorktree[] = [
  { path: "/repo", branch: "main", isPrimary: true },
  { path: "/repo.worktrees/fix-login", branch: "fix/login" },
  { path: "/repo.worktrees/spike", branch: "spike" },
];
