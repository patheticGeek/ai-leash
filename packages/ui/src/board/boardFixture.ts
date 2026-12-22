// A board for the stories and tests: two epics, ragged columns, a task with
// a working thread, one with an idle one, and older done tasks not loaded.

import type {
  Board,
  Epic,
  Task,
  TaskStatus,
  ThreadSummary,
} from "@ai-leash/core/types";
import type { TaskThread } from "./TaskDetailsDialog";

const NOW = 1_766_000_000;

function epic(id: string, title: string, color: string, position: number) {
  return {
    id,
    projectId: "p1",
    title,
    description: "",
    color,
    position,
    archived: false,
    createdAt: NOW,
    updatedAt: NOW,
  } satisfies Epic;
}

function task(
  number: number,
  title: string,
  status: TaskStatus,
  rest: Partial<Task> = {},
): Task {
  return {
    id: `t${number}`,
    projectId: "p1",
    epicId: null,
    number,
    title,
    description: "",
    status,
    priority: "medium",
    size: null,
    position: number * 1024,
    threadId: null,
    startedByProject: false,
    createdAt: NOW,
    updatedAt: NOW,
    startedAt: null,
    completedAt: null,
    agent: {},
    ...rest,
  };
}

export const WORKING_THREAD = "thread-5";

export const EPICS: Epic[] = [
  epic("e1", "Shared UI package", "#a855f7", 1024),
  epic("e2", "Keyboard everywhere", "#14b8a6", 2048),
];

export const BOARD: Board = {
  epics: EPICS,
  tasks: [
    task(1, "Write the release notes", "backlog", {
      priority: "low",
      size: "s",
    }),
    task(2, "Add a dark app icon", "backlog", { epicId: "e1" }),
    task(3, "Profile the transcript while a long reply streams in", "backlog", {
      priority: "high",
      size: "l",
      epicId: "e2",
    }),
    task(4, "Extract the composer", "todo", {
      priority: "urgent",
      size: "xl",
      epicId: "e1",
    }),
    task(5, "Move the board views", "in_progress", {
      priority: "high",
      size: "m",
      epicId: "e1",
      threadId: WORKING_THREAD,
    }),
    task(6, "One tab stop per list", "in_progress", {
      size: "m",
      epicId: "e2",
      threadId: "thread-6",
    }),
    task(8, "Scaffold the package", "done", {
      epicId: "e1",
      threadId: "thread-8",
    }),
  ],
  doneCount: 14,
  parallelMainCheckoutTasks: false,
};

// A started task's thread, mid-turn.
export const THREAD = {
  lastReply: {
    content: "The board views are in `packages/ui`; the stories are next.",
    createdAt: NOW,
  },
  agent: {
    agent: "Claude Code",
    model: "Opus",
    effort: null,
    permission: "Auto-review",
  },
} satisfies Partial<TaskThread>;

export function threadOf(task: Task): TaskThread {
  return {
    ...THREAD,
    summary: {
      id: task.threadId,
      title: task.title,
      worktreePath: `/home/me/.worktrees/task-${task.number}`,
      updatedAt: NOW,
    } as ThreadSummary,
    isWorking: true,
    startedAtMs: Date.now() - 192_000,
    branch: `task/${task.number}-board`,
  };
}
