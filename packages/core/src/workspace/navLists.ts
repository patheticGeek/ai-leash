// The nav panel's lists: which threads and projects it shows, in what order
// and grouped how (docs/features/project-board.md, "In the nav panel"). The
// phone's list of threads is made by the same rules.

import type { Preferences, ThreadSummary } from "../types/index.ts";

export type NavLayout = Preferences["sidebarLayout"];
export type NavTaskThreads = Preferences["sidebarTaskThreads"];

// What the rules look at. `projectRoot` stands for the project: whatever
// `NavListProject.path` is.
export type NavListThread = Pick<
  ThreadSummary,
  "projectRoot" | "role" | "taskId" | "done" | "updatedAt"
>;

export interface NavListProject {
  path: string;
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
  // Names a project a thread is in that isn't known.
  nameOf: (path: string, thread: T) => string,
): NavLists<T> {
  const isTaskThread = (t: T) => t.taskId !== null;
  const byRecency = (a: T, b: T) => b.updatedAt - a.updatedAt;
  const threads = allThreads.filter(
    (t) => t.role !== "project" && !(taskThreads === "hide" && isTaskThread(t)),
  );
  const openThreads = threads.filter((t) => !t.done).sort(byRecency);
  // "Grouped at the top" puts task threads first in each project, or first
  // in the one list when it's flat.
  const taskThreadsFirst = (list: T[]) =>
    taskThreads === "top"
      ? [...list.filter(isTaskThread), ...list.filter((t) => !isTaskThread(t))]
      : list;

  // Known projects in their usual order, then any project a thread still
  // points at that was forgotten from the list.
  const projects = [...knownProjects];
  const known = new Set(projects.map((p) => p.path));
  const boardThreads = new Map<string, T>();
  const latestByProject = new Map<string, number>();
  for (const t of allThreads) {
    const path = t.projectRoot;
    if (path === null) continue;
    if (!known.has(path)) {
      known.add(path);
      projects.push({ path, name: nameOf(path, t) });
    }
    if (t.role === "project" && !boardThreads.has(path)) {
      boardThreads.set(path, t);
    }
    latestByProject.set(
      path,
      Math.max(latestByProject.get(path) ?? 0, t.updatedAt),
    );
  }

  const openByProject = new Map<string, T[]>();
  for (const t of openThreads) {
    if (t.projectRoot === null) continue;
    const list = openByProject.get(t.projectRoot);
    if (list) list.push(t);
    else openByProject.set(t.projectRoot, [t]);
  }
  for (const [path, list] of openByProject) {
    openByProject.set(path, taskThreadsFirst(list));
  }

  return {
    projects,
    flatThreads: taskThreadsFirst(openThreads),
    openByProject,
    looseThreads: openThreads.filter((t) => t.projectRoot === null),
    doneThreads: threads.filter((t) => t.done).sort(byRecency),
    boardThreads,
    latestByProject,
  };
}

// Which projects are listed directly and which sit behind "More projects".
//
// The visible set is the `MAX_VISIBLE_PROJECTS` most recently opened
// projects (`projects.last_opened_at`, bumped by `set_project_root` every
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

export function splitNavPanelProjects<P extends { path: string }>(
  projects: P[],
  // A project's last use (ms or s — only compared); 0 when never recorded.
  recency: (path: string) => number,
  activeRoot: string | null,
  max: number = MAX_VISIBLE_PROJECTS,
): NavPanelProjectSplit<P> {
  // One entry per folder, whatever the callers merged together.
  const seen = new Set<string>();
  const unique = projects.filter((p) => {
    if (seen.has(p.path)) return false;
    seen.add(p.path);
    return true;
  });
  // `sort` is stable, so equal recency keeps the usual order.
  const ranked = [...unique].sort((a, b) => {
    if (a.path === activeRoot) return -1;
    if (b.path === activeRoot) return 1;
    return recency(b.path) - recency(a.path);
  });
  const shown = new Set(ranked.slice(0, Math.max(0, max)).map((p) => p.path));
  return {
    visible: unique.filter((p) => shown.has(p.path)),
    more: ranked.filter((p) => !shown.has(p.path)),
  };
}

// `navLists`' projects split that way, as the nav panel and the phone's list
// both show them.
export function navProjectSplit(
  { projects, latestByProject }: NavLists<unknown>,
  // When each was last opened, by path.
  lastOpened: ReadonlyMap<string, number>,
  activeRoot: string | null,
): NavPanelProjectSplit<NavListProject> {
  // For one the database has no row for, its latest thread.
  const recency = (path: string) =>
    lastOpened.get(path) ?? latestByProject.get(path) ?? 0;
  return splitNavPanelProjects(projects, recency, activeRoot);
}
