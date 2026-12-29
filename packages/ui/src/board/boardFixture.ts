// A board for the stories and tests: two epics, ragged columns, a task with
// a working thread, one with an idle one, and older done tasks not loaded.

import type {
  Board,
  BoardEpic,
  BoardTask,
  TaskStatus,
  Thread,
} from "@ai-leash/core/types";
import type { TaskThread } from "./TaskDetailsDialog";

const NOW = Math.floor(Date.now() / 1000);
const DAY = 86_400;

function task(
  number: number,
  title: string,
  status: TaskStatus,
  rest: Partial<BoardTask> = {},
): BoardTask {
  return {
    id: `t${number}`,
    number,
    title,
    status,
    priority: "medium",
    createdAt: NOW,
    updatedAt: NOW,
    ...rest,
  };
}

export const WORKING_THREAD = "thread-5";

export const EPICS: BoardEpic[] = [
  {
    id: "e1",
    title: "Shared UI package",
    color: "#a855f7",
    openCount: 3,
    doneCount: 6,
    lastChangeAt: NOW,
  },
  {
    id: "e2",
    title: "Keyboard everywhere",
    color: "#14b8a6",
    openCount: 2,
    lastChangeAt: NOW - 3 * DAY,
  },
];

export const BOARD: Board = {
  epics: EPICS,
  tasks: [
    task(1, "Write the release notes", "backlog", {
      priority: "low",
      size: "s",
      updatedAt: NOW - 30 * DAY,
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
      label: "ENG-482",
      issueUrl: "https://example.atlassian.net/browse/ENG-482",
      pullRequestUrl: "https://example.com/pull/7",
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

export function threadOf(task: BoardTask): TaskThread {
  return {
    ...THREAD,
    summary: {
      id: task.threadId,
      title: task.title,
      worktreePath: `/home/me/.worktrees/task-${task.number}`,
      updatedAt: NOW,
    } as Thread,
    isWorking: true,
    startedAtMs: Date.now() - 192_000,
    branch: `task/${task.number}-board`,
  };
}
