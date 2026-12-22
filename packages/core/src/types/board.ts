// The shapes of a project's board: tasks, epics, and starting and
// finishing a task.

import type { PermissionLevel } from "./threads.ts";

export type TaskStatus = "backlog" | "todo" | "in_progress" | "review" | "done";

export type TaskPriority = "urgent" | "high" | "medium" | "low";

export type TaskSize = "xs" | "s" | "m" | "l" | "xl";

// Values a task can override from Settings.
export interface TaskAgentSettings {
  modelBackendId?: string | null;
  model?: string | null;
  // The effort level.
  effort?: string | null;
  // AI Leash's own permission level.
  permissionMode?: PermissionLevel | null;
  // An ACP agent's own mode, for agents that have modes.
  agentMode?: string | null;
}

// Agent/model selection used only when starting a task.
export interface AgentDefaults extends TaskAgentSettings {
  backendId?: string | null;
}

// One card on a project's board — Rust's `db::Task`.
export interface Task {
  id: string;
  projectId: string;
  epicId: string | null;
  // Per-project `#N`, never reused.
  number: number;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  size: TaskSize | null;
  // Order within its column (ascending).
  position: number;
  // The task's thread, once started.
  threadId: string | null;
  // Started by the project thread (`start_task`), so its thread reports back
  // there when it's done.
  startedByProject: boolean;
  createdAt: number; // epoch seconds
  updatedAt: number;
  startedAt: number | null;
  completedAt: number | null;
  agent: TaskAgentSettings;
}

export interface Epic {
  id: string;
  projectId: string;
  title: string;
  description: string;
  color: string;
  position: number;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

// Everything one board shows — `get_board`.
export interface Board {
  tasks: Task[];
  epics: Epic[];
  // All done tasks, including the older ones `tasks` leaves out.
  doneCount: number;
  parallelMainCheckoutTasks: boolean;
}

export interface BoardSummary {
  projectRoot: string;
  backlog: number;
  todo: number;
  inProgress: number;
  review: number;
  done: number;
}

export interface NewTask {
  title: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  size?: TaskSize | null;
  epicId?: string | null;
  agent?: TaskAgentSettings;
}

// Absent fields are left alone; `null` clears `size`/`epicId`.
export type TaskPatch = Partial<
  Pick<
    Task,
    "title" | "description" | "status" | "priority" | "size" | "epicId"
  >
> & { agent?: TaskAgentSettings };

export interface NewEpic {
  title: string;
  description?: string;
  color?: string;
}

export type EpicPatch = Partial<
  Pick<Epic, "title" | "description" | "color" | "archived">
>;

// How to start a board task — all optional (Rust's `StartOptions`).
export interface StartTaskOptions {
  backendId?: string;
  model?: string;
  effort?: string | null;
  agentMode?: string | null;
  permissionLevel?: PermissionLevel | null;
}

// What removing a task's worktree would lose.
export interface WorktreeChanges {
  uncommitted: string[];
  unmergedCommits: string[];
}

export type FinishTaskOutcome =
  | { outcome: "done"; task: Task }
  | { outcome: "needsConfirmation"; changes: WorktreeChanges };

export type ThreadDoneOutcome =
  | { outcome: "done"; task: Task | null }
  | { outcome: "needsConfirmation"; task: Task; changes: WorktreeChanges };
