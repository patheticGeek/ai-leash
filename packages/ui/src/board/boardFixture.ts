import { threadsOf } from "@ai-leash/core/board";
// A board for the stories and tests: two epics, ragged columns, a task with
// a working thread, one with an idle one, and older done tasks not loaded.

import type {
  Board,
  BoardEpic,
  BoardTask,
  TaskStatus,
  Thread,
} from "@ai-leash/core/types";
import type { TaskThread, TaskThreadSetup } from "./TaskDetailsDialog";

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
      threads: [
        { id: "thread-6", title: "One tab stop per list" },
        { id: "thread-7", title: "Try it on the nav panel" },
        { id: "thread-3", title: "Look into roving focus", isDone: true },
      ],
    }),
    task(8, "Scaffold the package", "done", {
      epicId: "e1",
      threadId: "thread-8",
    }),
  ],
  doneCount: 14,
};

// What a started task's thread runs with.
export const setupOf = (task: BoardTask): TaskThreadSetup => ({
  agent: {
    agent: "Claude Code",
    model: "Opus",
    effort: null,
    permission: "Auto-review",
  },
  worktreePath: `/home/me/.worktrees/task-${task.number}`,
  branch: `task/${task.number}-board`,
});

// Its threads: the first is mid-turn.
export const threadsOfTask = (task: BoardTask): TaskThread[] =>
  threadsOf(task).map((thread, i) => ({
    thread,
    summary: thread.isDone
      ? undefined
      : ({
          id: thread.id,
          title: thread.title,
          worktreePath: `/home/me/.worktrees/task-${task.number}`,
          updatedAt: NOW,
          ...(i === 0
            ? {
                state: "running",
                runningSince: Math.floor(Date.now() / 1000) - 192,
              }
            : { state: "idle" }),
        } as Thread),
  }));
