// What's sent of a new or changed task or epic (`board.create_task`,
// `board.update_task`, `board.update_epic`), apart from which it's about.

import type {
  CreateTaskParams,
  UpdateEpicParams,
  UpdateTaskParams,
} from "./generated/host.ts";

export type NewTask = Omit<CreateTaskParams, "projectId">;
export type TaskPatch = Omit<UpdateTaskParams, "taskId">;
export type EpicPatch = Omit<UpdateEpicParams, "epicId">;
