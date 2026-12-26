import type { Project, Thread } from "../types/index.ts";
import type { RemoteThread } from "./messages.ts";
import type { RemoteState } from "./state.ts";

/** A project, as far as a list of threads needs it. */
export type ListedProject = Pick<Project, "id" | "name" | "lastOpenedAt"> &
  Partial<Pick<Project, "rootPath" | "iconPath" | "threadCount" | "branch">>;

/** Projects in the nav panel's order, and the threads for a list. */
export interface Lists {
  projects: readonly ListedProject[];
  threads: readonly Thread[];
}

function asThread(thread: RemoteThread): Thread {
  const {
    title,
    projectId,
    projectName: _,
    taskNumber,
    runningSince,
    lastReplyAt,
    ...rest
  } = thread;
  return {
    ...rest,
    title: title ?? undefined,
    projectId: projectId ?? undefined,
    // It says which task by its number only.
    ...(taskNumber === null ? {} : { taskId: `${taskNumber}`, taskNumber }),
    runningSince: runningSince ?? undefined,
    lastReplyAt: lastReplyAt ?? undefined,
  };
}

/** What a desktop says of its threads by itself, in the host API's shapes: for
 * one that doesn't have the topics `threads` and `projects`, or hasn't told
 * them yet. */
export function pushedLists({
  projects,
  threads,
}: Pick<RemoteState, "projects" | "threads">): Lists {
  // The first desktops had no list of projects: only their threads know them.
  const others = new Map<string, ListedProject>();
  for (const { projectId, projectName, updatedAt } of threads) {
    if (projectId === null || projects.some((p) => p.id === projectId))
      continue;
    const lastOpenedAt = Math.max(
      others.get(projectId)?.lastOpenedAt ?? 0,
      updatedAt,
    );
    const name = projectName ?? projectId;
    others.set(projectId, { id: projectId, name, lastOpenedAt });
  }
  return {
    projects: [...projects, ...others.values()],
    threads: threads.map(asThread),
  };
}
