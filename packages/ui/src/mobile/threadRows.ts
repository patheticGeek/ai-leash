import {
  type ListedProject,
  type Lists,
  promptThreadId,
  type RemotePrompt,
} from "@ai-leash/core/remote";
import { fuzzyFilter, taskLabel, threadTitle } from "@ai-leash/core/text";
import type { Thread } from "@ai-leash/core/types";
import {
  type NavLayout,
  type NavTaskThreads,
  navLists,
  navProjectSplit,
  runningSummary,
  type ThreadActivity,
  threadWork,
} from "@ai-leash/core/workspace";
import type { IconColor, IconType } from "@astryxdesign/core/Icon";
import {
  Circle,
  CircleCheck,
  CircleX,
  LoaderCircle,
  MessageCircleQuestionMark,
  ShieldAlert,
  Timer,
} from "lucide-react";

/** Undefined for a thread without one. */
export const projectNameOf = (
  { projectId }: Pick<Thread, "projectId">,
  projects: Lists["projects"],
): string | undefined => projects.find((p) => p.id === projectId)?.name;

/** Its worktree's branch, or for one in the main checkout its project's. */
export const branchOf = (
  {
    worktreePath,
    branch,
    projectId,
  }: Pick<Thread, "worktreePath" | "branch" | "projectId">,
  projects: Lists["projects"],
): string | undefined =>
  worktreePath
    ? branch
    : (projects.find((p) => p.id === projectId)?.branch ?? branch);

/** As the desktop's notifications name a thread. */
export function threadName(
  thread: Thread | undefined,
  projects: Lists["projects"],
): string {
  if (!thread) return "New thread";
  const title = thread.title || projectNameOf(thread, projects) || "New thread";
  return thread.taskNumber === undefined
    ? title
    : `${taskLabel({ number: thread.taskNumber })}: ${title}`;
}

export type ThreadStatus = NonNullable<Thread["waitingFor"]> | Thread["state"];

export const THREAD_STATUS: Record<
  ThreadStatus,
  { label: string; icon: IconType; color: IconColor }
> = {
  permission: {
    label: "Needs permission",
    icon: ShieldAlert,
    color: "warning",
  },
  question: {
    label: "Asked a question",
    icon: MessageCircleQuestionMark,
    color: "warning",
  },
  // A newer desktop asks what this app can't show.
  unknown: {
    label: "Answer on your computer",
    icon: MessageCircleQuestionMark,
    color: "warning",
  },
  // As the desktop's: the theme's accent is white.
  running: { label: "Running", icon: LoaderCircle, color: "blue" },
  failed: { label: "Failed", icon: CircleX, color: "error" },
  rate_limited: { label: "Usage limit", icon: Timer, color: "warning" },
  finished: { label: "Finished", icon: CircleCheck, color: "success" },
  idle: { label: "Idle", icon: Circle, color: "secondary" },
};

/** Whether it stands still until the user answers. */
export const isWaiting = (status: ThreadStatus) =>
  status === "permission" || status === "question" || status === "unknown";

export interface ThreadRow {
  id: string;
  /** As the nav panel's row has it. */
  title: string;
  status: ThreadStatus;
  projectName: string;
  /** What's checked out where it works. */
  branch: string | null;
  taskNumber: number | null;
  /** What `status` says of its work, for the nav panel's own timer. */
  activity: ThreadActivity;
  lastReplyAt: number | null;
  isDone: boolean;
  /** How many run under it. */
  subAgents: number;
  terminals: number;
}

function threadRow(
  thread: Thread,
  projectName: string | undefined,
  waitingFor: RemotePrompt["kind"] | undefined,
  branch: string | undefined = thread.branch,
): ThreadRow {
  const { runningSince, runningSubAgents = 0, runningTerminals = 0 } = thread;
  // How it is in a newer desktop's words says nothing here.
  const state = thread.state === "unknown" ? "idle" : thread.state;
  const activity: ThreadActivity = {
    startedAtMs:
      state === "running" && runningSince !== undefined
        ? runningSince * 1000
        : null,
    runningUnder: runningSummary({
      subAgents: runningSubAgents,
      commands: runningTerminals,
      limited: 0,
    }),
  };
  return {
    id: thread.id,
    title: thread.isBoard ? "Board" : threadTitle(thread),
    status: waitingFor ?? (threadWork(activity) ? "running" : state),
    projectName: projectName ?? "No project",
    branch: branch ?? null,
    taskNumber: thread.taskNumber ?? null,
    activity,
    lastReplyAt: thread.lastReplyAt ?? null,
    isDone: thread.isDone === true,
    subAgents: runningSubAgents,
    terminals: runningTerminals,
  };
}

/** One thread's, for a screen that has no list. */
export const threadRowOf = (
  thread: Thread,
  projectName: string,
  prompts: readonly RemotePrompt[],
): ThreadRow =>
  threadRow(
    thread,
    projectName,
    prompts.find((p) => promptThreadId(p) === thread.id)?.kind ??
      thread.waitingFor,
  );

/** How the user has the list, on this phone. */
export interface ThreadsView {
  layout: NavLayout;
  taskThreads: NavTaskThreads;
}

export interface ProjectRow {
  id: string;
  name: string;
  /** Its own thread, once it's in use. */
  board: ThreadRow | undefined;
  threads: ThreadRow[];
}

export interface ThreadLists {
  /** Those that stand still until the user answers, a project's own thread and
   * what the filter leaves out too. They're in the other lists as well. */
  waiting: ThreadRow[];
  /** The Threads section: every one in the flat layout, else those with no
   * project. */
  threads: ThreadRow[];
  projects: ProjectRow[];
  /** Behind "More projects". */
  moreProjects: ProjectRow[];
  /** The Done group's, of every project: as many as were loaded. */
  done: ThreadRow[];
}

/** Those with every word of `query` in their title, task or project, the best
 * match first; all of them without one. */
export const findThreads = (threads: readonly ThreadRow[], query: string) =>
  fuzzyFilter(query, threads, ({ title, projectName, taskNumber }) => [
    title,
    projectName,
    ...(taskNumber === null ? [] : [taskLabel({ number: taskNumber })]),
  ]);

/** As the desktop's command palette names it. */
export const boardName = (projectName: string) => `${projectName} Board`;

/** The projects whose board `query` finds, as `findThreads`. */
export const findBoards = <P extends { name: string }>(
  projects: readonly P[],
  query: string,
) => fuzzyFilter(query, projects, ({ name }) => [boardName(name), "Projects"]);

/** The projects in use, the one something happened in last first: with an open
 * thread, one of its own, or tasks on its board (`withTasks`). */
export function projectsInUse(
  projects: readonly ListedProject[],
  threads: readonly Thread[],
  withTasks: readonly string[],
): ListedProject[] {
  const last = new Map<string, number>();
  const inUse = new Set(withTasks);
  for (const { projectId, updatedAt, isBoard, isDone } of threads) {
    if (projectId === undefined) continue;
    last.set(projectId, Math.max(last.get(projectId) ?? 0, updatedAt));
    if (isBoard || !isDone) inUse.add(projectId);
  }
  return projects
    .filter(({ id }) => inUse.has(id))
    .sort((a, b) => (last.get(b.id) ?? 0) - (last.get(a.id) ?? 0));
}

/** The nav panel's lists, by its own rules. */
export function threadLists(
  { projects, threads, prompts }: Lists & { prompts: readonly RemotePrompt[] },
  { layout, taskThreads }: ThreadsView,
): ThreadLists {
  const asked = new Map(prompts.map((p) => [promptThreadId(p), p.kind]));
  const lists = navLists(
    threads.map((thread) => ({
      ...thread,
      row: threadRow(
        thread,
        projectNameOf(thread, projects),
        asked.get(thread.id) ?? thread.waitingFor,
        branchOf(thread, projects),
      ),
    })),
    projects,
    taskThreads,
  );
  const lastOpened = new Map(projects.map((p) => [p.id, p.lastOpenedAt]));
  // The computer's open project needs no telling: it was opened last.
  const split = navProjectSplit(lists, lastOpened, null);
  const projectRow = ({ id, name }: (typeof lists.projects)[number]) => ({
    id,
    name,
    board: lists.boardThreads.get(id)?.row,
    threads: (lists.openByProject.get(id) ?? []).map((t) => t.row),
  });
  return {
    waiting: threads
      .filter((t) => t.mainThreadId === undefined)
      .map((t) =>
        threadRow(
          t,
          projectNameOf(t, projects),
          asked.get(t.id) ?? t.waitingFor,
          branchOf(t, projects),
        ),
      )
      .filter((row) => isWaiting(row.status)),
    threads: (layout === "flat" ? lists.flatThreads : lists.looseThreads).map(
      (t) => t.row,
    ),
    projects: split.visible.map(projectRow),
    moreProjects: split.more.map(projectRow),
    done: lists.doneThreads.map((t) => t.row),
  };
}
