// The nav panel's lists: which threads and projects it shows, in what order
// and grouped how (docs/features/project-board.md, "In the nav panel"). The
// phone's list of threads is made by the same rules.

import type { Preferences, Thread } from "../types/index.ts";

export type NavLayout = Preferences["sidebarLayout"];
export type NavTaskThreads = Preferences["sidebarTaskThreads"];

// What the rules look at.
export type NavListThread = Pick<
  Thread,
  "projectId" | "isBoard" | "taskId" | "linkedTasks" | "isDone" | "updatedAt"
>;

/** It works on one of the board's tasks. An older computer only tells of the one
 * it was started for. */
export const isTaskThread = (
  thread: Pick<Thread, "taskId" | "linkedTasks">,
): boolean => thread.taskId !== undefined || !!thread.linkedTasks?.length;

export interface NavListProject {
  id: string;
  name: string;
}

export interface NavLists<T> {
  projects: NavListProject[];
  // The open threads: all of them (the flat layout), by project, and those
  // with no project (the grouped layout's own section).
  flatThreads: T[];
  openByProject: Map<string, T[]>;
  looseThreads: T[];
  doneThreads: T[];
  // Each project's own thread, which its board shows. It's its project's row,
  // never a thread's.
  boardThreads: Map<string, T>;
  // When each project's latest thread last changed.
  latestByProject: Map<string, number>;
}

export function navLists<T extends NavListThread>(
  allThreads: readonly T[],
  // In their usual order.
  knownProjects: readonly NavListProject[],
  taskThreads: NavTaskThreads,
  // Names a project a thread is in that isn't known. Left out: it isn't
  // listed.
  nameOf?: (projectId: string, thread: T) => string,
): NavLists<T> {
  const byRecency = (a: T, b: T) => b.updatedAt - a.updatedAt;
  const threads = allThreads.filter(
    (t) => !t.isBoard && !(taskThreads === "hide" && isTaskThread(t)),
  );
  const openThreads = threads.filter((t) => !t.isDone).sort(byRecency);
  // "Grouped at the top" puts task threads first in each project, or first
  // in the one list when it's flat.
  const taskThreadsFirst = (list: T[]) =>
    taskThreads === "top"
      ? [...list.filter(isTaskThread), ...list.filter((t) => !isTaskThread(t))]
      : list;

  // Known projects in their usual order, then the others a thread is in.
  const projects = [...knownProjects];
  const known = new Set(projects.map((p) => p.id));
  const boardThreads = new Map<string, T>();
  const latestByProject = new Map<string, number>();
  for (const t of allThreads) {
    const id = t.projectId;
    if (id === undefined) continue;
    if (nameOf && !known.has(id)) {
      known.add(id);
      projects.push({ id, name: nameOf(id, t) });
    }
    if (t.isBoard && !boardThreads.has(id)) boardThreads.set(id, t);
    latestByProject.set(
      id,
      Math.max(latestByProject.get(id) ?? 0, t.updatedAt),
    );
  }

  const openByProject = new Map<string, T[]>();
  for (const t of openThreads) {
    if (t.projectId === undefined) continue;
    const list = openByProject.get(t.projectId);
    if (list) list.push(t);
    else openByProject.set(t.projectId, [t]);
  }
  for (const [id, list] of openByProject) {
    openByProject.set(id, taskThreadsFirst(list));
  }

  return {
    projects,
    flatThreads: taskThreadsFirst(openThreads),
    openByProject,
    looseThreads: openThreads.filter((t) => t.projectId === undefined),
    doneThreads: threads.filter((t) => t.isDone).sort(byRecency),
    boardThreads,
    latestByProject,
  };
}

// Which projects are listed directly and which sit behind "More projects".
//
// The visible set is the `MAX_VISIBLE_PROJECTS` most recently opened
// projects (`lastOpenedAt`, bumped by `projects.open` every
// time a project is opened — a thread, its board or a new thread in it), with
// the open project always among them. Opening one from "More projects"
// therefore promotes it and drops the least recent one.
//
// Ordering is kept stable on purpose: the visible rows stay in the nav panel's
// usual project order (the order they were added), so switching between
// projects already shown never reshuffles them — only a promotion changes
// the set. "More projects" lists the rest most recent first, for finding.

export const MAX_VISIBLE_PROJECTS = 5;

export interface NavPanelProjectSplit<P> {
  visible: P[];
  more: P[];
}

export function splitNavPanelProjects<P extends { id: string }>(
  projects: P[],
  // A project's last use (ms or s — only compared); 0 when never recorded.
  recency: (id: string) => number,
  activeId: string | null,
  max: number = MAX_VISIBLE_PROJECTS,
): NavPanelProjectSplit<P> {
  // One entry per project, whatever the callers merged together.
  const seen = new Set<string>();
  const unique = projects.filter((p) => {
    if (seen.has(p.id)) return false;
    seen.add(p.id);
    return true;
  });
  // `sort` is stable, so equal recency keeps the usual order.
  const ranked = [...unique].sort((a, b) => {
    if (a.id === activeId) return -1;
    if (b.id === activeId) return 1;
    return recency(b.id) - recency(a.id);
  });
  const shown = new Set(ranked.slice(0, Math.max(0, max)).map((p) => p.id));
  return {
    visible: unique.filter((p) => shown.has(p.id)),
    more: ranked.filter((p) => !shown.has(p.id)),
  };
}

// `navLists`' projects split that way, as the nav panel and the phone's list
// both show them.
export function navProjectSplit(
  { projects, latestByProject }: NavLists<unknown>,
  // When each was last opened, by id.
  lastOpened: ReadonlyMap<string, number>,
  activeId: string | null,
): NavPanelProjectSplit<NavListProject> {
  // For one that isn't known, its latest thread.
  const recency = (id: string) =>
    lastOpened.get(id) ?? latestByProject.get(id) ?? 0;
  return splitNavPanelProjects(projects, recency, activeId);
}
