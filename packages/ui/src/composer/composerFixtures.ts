import type { TodoList } from "@ai-leash/core/transcript";
import type {
  AcpCommandInfo,
  GitBranch,
  GitWorktree,
  QueuedMessage,
} from "@ai-leash/core/types";
import type { ComposerToolbarProps } from "./ComposerToolbar";
import type { MentionOption } from "./MentionMenu";
import { PERMISSION_LEVEL_OPTIONS } from "./permissionModes";

// What the stories of this folder show.

export const commands: AcpCommandInfo[] = [
  { name: "clear", description: "Start over", hint: null },
  { name: "compact", description: "Summarize the thread", hint: null },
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
];

export const todo: TodoList = {
  planId: "todos",
  entries: [
    { content: "Read the permission code", status: "completed" },
    { content: "Add the plan permission kind", status: "completed" },
    {
      content:
        "Keep each thread's plans in its stream state, rebuilt from the saved transcript on reload",
      status: "in_progress",
    },
    { content: "Pin the to-do list above the composer", status: "pending" },
    { content: "Drop the old popup path", status: "cancelled" },
  ],
};

function queuedMessage(
  id: number,
  text: string,
  error: string | null = null,
): QueuedMessage {
  return {
    id,
    text,
    error,
    threadId: "story",
    attachments: [],
    backendId: "claude",
    model: "sonnet",
    effort: null,
    agentMode: null,
  };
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
  { name: "fix/login", isCurrent: false },
  { name: "ui/composer", isCurrent: false },
];

export const worktrees: GitWorktree[] = [
  { path: "/repo", branch: "main", isPrimary: true },
  { path: "/repo.worktrees/fix-login", branch: "fix/login", isPrimary: false },
  { path: "/repo.worktrees/spike", branch: "spike", isPrimary: false },
];
