// A project's board on the phone: what the `board.…` methods (`rpc.ts`) take
// and give, and what `board:<project id>` tells. `crates/protocol/src/board.rs`
// mirrors it, under the same rules as `messages.ts`.
//
// Looking at a board and its tasks takes Read; every change to them Read &
// write.

import { TASK_PRIORITIES, TASK_SIZES, TASK_STATUSES } from "../board/index.ts";
import type {
  Epic,
  Task,
  TaskAgentSettings,
  TaskPriority,
  TaskSize,
  TaskStatus,
} from "../types/index.ts";
import type {
  ComposeAgent,
  ComposeOptions,
  ComposePick,
  PermissionChoice,
} from "./compose.ts";
import type { FinishConfirmation } from "./threadActions.ts";

/** Nothing, for now: it was done. */
type Done = Record<string, never>;

interface OnTask {
  taskId: string;
}

export interface BoardMethods {
  /** `not_found` for a project that isn't in the phone's list. */
  "board.get": {
    /** `includeOlderDone`: also those done more than 30 days ago. */
    params: { projectId: string; includeOlderDone?: true };
    result: RemoteBoard;
  };
  /** How many tasks each column has, of the projects in the phone's list that
   * have any. */
  "board.summaries": {
    params: Record<string, never>;
    result: { boards: RemoteBoardSummary[] };
  };
  "board.task": { params: OnTask; result: RemoteTaskDetails };
  /** Who would work on a task with this set for it. `size` has a say in the
   * effort. The models to pick from are `new_thread.models`. */
  "board.options": {
    params: { agent: RemoteTaskAgent; size?: TaskSize };
    result: ComposeOptions;
  };
  /** The project's own thread, made now if there's none yet. */
  "board.open_thread": {
    params: { projectId: string };
    result: { threadId: string };
  };
  /** At the end of its column. */
  "board.create_task": {
    params: {
      projectId: string;
      title: string;
      /** Markdown. */
      description?: string;
      status?: TaskStatus;
      priority?: TaskPriority;
      size?: TaskSize;
      epicId?: string;
      agent?: RemoteTaskAgent;
    };
    result: { task: RemoteTask };
  };
  /** Changes what's there, and leaves the rest. `null` for no size or epic from
   * now on. `agent`: all of it. */
  "board.update_task": {
    params: OnTask & {
      title?: string;
      description?: string;
      priority?: TaskPriority;
      size?: TaskSize | null;
      epicId?: string | null;
      agent?: RemoteTaskAgent;
    };
    result: Done;
  };
  /** Before that one, or at the column's end. Not into Done: that's
   * `board.finish_task`. */
  "board.move_task": {
    params: OnTask & { status: TaskStatus; beforeTaskId?: string };
    result: Done;
  };
  /** Its thread stays. */
  "board.delete_task": { params: OnTask; result: Done };
  /** `agent`: in the place of what's set for the task. In a git repository it
   * gets a worktree on a new branch. */
  "board.start_task": {
    params: OnTask & { agent?: RemoteTaskAgent };
    result: { threadId: string };
  };
  /** Its thread is stopped and done too, and its worktree removed. With
   * `needsConfirmation` nothing was done: the user has to say so first, and
   * then it's asked again with `isConfirmed`. */
  "board.finish_task": {
    params: OnTask & { isConfirmed?: true };
    result: { needsConfirmation?: FinishConfirmation };
  };
  "board.create_epic": {
    /** `color`: as CSS writes it, with six digits. */
    params: {
      projectId: string;
      title: string;
      description?: string;
      color?: string;
    };
    result: { epic: RemoteEpic };
  };
  "board.update_epic": {
    params: {
      epicId: string;
      title?: string;
      description?: string;
      color?: string;
      isArchived?: boolean;
    };
    result: Done;
  };
  /** Its tasks stay, without one. */
  "board.delete_epic": { params: { epicId: string }; result: Done };
  /** Takes it out of the app, with its board and its threads. Its folder
   * stays. */
  "board.remove_project": { params: { projectId: string }; result: Done };
}

export interface RemoteBoard {
  /** Those of one status in the order of its column. Of very many done ones,
   * only the latest. */
  tasks: RemoteTask[];
  /** In their order. */
  epics: RemoteEpic[];
  /** All that are done, those too that `tasks` leaves out. */
  doneCount: number;
  /** The project isn't a git repository: its tasks work in its one folder, not
   * each in a worktree. */
  isSharedCheckout?: boolean;
}

/** A task as its card has it. */
export interface RemoteTask {
  id: string;
  /** What people call it by, as `Task 12`. */
  number: number;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  size?: TaskSize;
  epicId?: string;
  /** Once it was started. It can be deleted by now. */
  threadId?: string;
  /** Epoch seconds, as the next ones. */
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  completedAt?: number;
}

export interface RemoteEpic {
  id: string;
  title: string;
  description?: string;
  color: string;
  /** Not offered for tasks any more. Those that have it keep it. */
  isArchived?: boolean;
}

export interface RemoteBoardSummary {
  projectId: string;
  backlog: number;
  todo: number;
  inProgress: number;
  review: number;
  done: number;
}

export interface RemoteTaskDetails {
  task: RemoteTask;
  /** Markdown. */
  description: string;
  agent: RemoteTaskAgent;
  thread?: RemoteTaskThread;
}

/** Who works on a task, where that's set for it: the rest is as the computer's
 * Settings have it for tasks. */
export type RemoteTaskAgent = ComposePick;

/** What a task's thread runs with, by name. */
export interface RemoteTaskThread {
  agent: ComposeAgent;
  /** None, as the next: the agent's own default. */
  model?: string;
  effort?: string;
  /** One of the agent's own, in the place of `permission`. */
  mode?: string;
  permission?: PermissionChoice;
  /** The folder's name. None: it works in the project's own. */
  worktree?: string;
  /** The full path of where it works. None: an older computer. */
  checkoutPath?: string;
  /** None: none is checked out there. */
  branch?: string;
}

/** A task, an epic or the order isn't as it was: read the board again, and a
 * task that's open. Whether a task's thread runs is in the list, not here. */
export type BoardTopicEvent = { type: "changed" };

/** Null for one of a newer desktop's. */
export function readBoardEvent(event: BoardTopicEvent): BoardTopicEvent | null {
  return event.type === "changed" ? event : null;
}

/** What this app doesn't know of a newer desktop's is as for a task that nobody
 * has looked at yet. */
function readRemoteTask(task: RemoteTask): RemoteTask {
  const { size, ...rest } = task;
  return {
    ...rest,
    status: TASK_STATUSES.includes(task.status) ? task.status : "backlog",
    priority: TASK_PRIORITIES.includes(task.priority)
      ? task.priority
      : "medium",
    ...(size && TASK_SIZES.includes(size) ? { size } : {}),
  };
}

export const readNewTask = ({ task }: { task: RemoteTask }) => ({
  task: readRemoteTask(task),
});

export function readRemoteBoard(board: RemoteBoard): RemoteBoard {
  const { tasks = [], epics = [], doneCount = 0 } = board;
  return { ...board, tasks: tasks.map(readRemoteTask), epics, doneCount };
}

export function readSummaries({
  boards = [],
}: {
  boards: RemoteBoardSummary[];
}) {
  const none = { backlog: 0, todo: 0, inProgress: 0, review: 0, done: 0 };
  return { boards: boards.map((board) => ({ ...none, ...board })) };
}

export function readTaskDetails(details: RemoteTaskDetails): RemoteTaskDetails {
  const { task, description = "", agent = {} } = details;
  return { ...details, task: readRemoteTask(task), description, agent };
}

// ---- As the app has it ------------------------------------------------------

const LEVELS = {
  ask_first: "ask-first",
  auto_review: "auto-review",
  full_access: "full-access",
} as const;

/** `index`: its place in what the computer sent, which is in order. */
export function readTask(
  task: RemoteTask,
  projectId: string,
  index = 0,
): Omit<Task, "description" | "agent"> {
  return {
    id: task.id,
    projectId,
    epicId: task.epicId ?? null,
    number: task.number,
    title: task.title,
    status: task.status,
    priority: task.priority,
    size: task.size ?? null,
    position: (index + 1) * 1024,
    threadId: task.threadId ?? null,
    startedByProject: false,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    startedAt: task.startedAt ?? null,
    completedAt: task.completedAt ?? null,
  };
}

export const readEpic = (
  { isArchived = false, description = "", ...epic }: RemoteEpic,
  projectId: string,
  index = 0,
): Epic => ({
  ...epic,
  projectId,
  description,
  position: index + 1,
  archived: isArchived,
  createdAt: 0,
  updatedAt: 0,
});

/** A level this app doesn't know is left out, as in `readComposeOptions`. */
export const readTaskAgent = (agent: RemoteTaskAgent): TaskAgentSettings => ({
  modelBackendId: agent.agent ?? null,
  model: agent.model ?? null,
  effort: agent.effort ?? null,
  agentMode: agent.mode ?? null,
  permissionMode: (agent.permission && LEVELS[agent.permission]) ?? null,
});

const LEVEL_NAMES = Object.keys(LEVELS) as PermissionChoice[];

/** The other way around. */
export function writeTaskAgent({
  modelBackendId: agent,
  model,
  effort,
  agentMode: mode,
  permissionMode,
}: TaskAgentSettings): RemoteTaskAgent {
  const permission = LEVEL_NAMES.find((l) => LEVELS[l] === permissionMode);
  return {
    ...(agent ? { agent } : {}),
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    ...(mode ? { mode } : {}),
    ...(permission ? { permission } : {}),
  };
}
