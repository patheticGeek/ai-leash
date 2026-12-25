import type {
  RemoteSideThread,
  RemoteSubAgent,
  RemoteThread,
} from "@ai-leash/core/remote";
import { taskLabel, threadLabel, threadTitle } from "@ai-leash/core/text";
import {
  type RunningCounts,
  rateLimitText,
  runningSummary,
} from "@ai-leash/core/workspace";
import type { StaticThread } from "../thread/threadSurface";
import type { ThreadStatus } from "./threadRows";

/** The thread a screen shows: one of the list's, or one that belongs to one of
 * those. */
export type OpenThread =
  | { kind: "thread"; thread: RemoteThread }
  | { kind: "sub-agent"; subAgent: RemoteSubAgent }
  | { kind: "side-thread"; sideThread: RemoteSideThread };

const SUB_AGENT_STATE = {
  running: { status: "running", label: "Running" },
  finished: { status: "finished", label: "Finished" },
  failed: { status: "failed", label: "Failed" },
} as const;

/** How a sub-agent is doing, in words and as a thread's icon. `now`: epoch ms. */
export function subAgentState(
  { state, limitResetsAt }: RemoteSubAgent,
  now: number,
): { status: ThreadStatus; label: string } {
  return state !== "running" && limitResetsAt
    ? {
        status: "rate_limited",
        label: rateLimitText(limitResetsAt * 1000, now),
      }
    : SUB_AGENT_STATE[state];
}

/** "opus (high)"; undefined while the computer doesn't say. */
export const subAgentModel = ({
  model,
  effort,
}: RemoteSubAgent): string | undefined =>
  model && effort ? `${model} (${effort})` : model || undefined;

/** What there is to say of a thread's sub-agents (`runningSummary`). */
export function subAgentCounts(
  subAgents: readonly RemoteSubAgent[],
  now: number,
): RunningCounts {
  const ended = subAgents.filter((s) => s.state !== "running");
  const limits = ended.flatMap((s) => s.limitResetsAt ?? []);
  const limitReset = limits.filter((at) => at * 1000 <= now).length;
  return {
    subAgents: subAgents.length - ended.length,
    limited: limits.length - limitReset,
    limitReset,
    commands: 0,
  };
}

/** Those that stopped at a usage limit: they wait for the user. */
export const limitedSummary = (counts: RunningCounts) =>
  runningSummary({ ...counts, subAgents: 0, commands: 0 });

/** What it's called. */
export function openThreadTitle(open: OpenThread | null): string {
  switch (open?.kind) {
    case "thread":
      return open.thread.isBoard ? "Project thread" : threadTitle(open.thread);
    case "sub-agent":
      return open.subAgent.description;
    case "side-thread":
      return open.sideThread.title ?? "Side thread";
    default:
      return "Thread";
  }
}

/** What it is, for the line under its name. */
export function openThreadPlace(open: OpenThread | null): string[] {
  switch (open?.kind) {
    case "thread": {
      const { projectName, taskNumber } = open.thread;
      return [
        projectName ?? "No project",
        ...(taskNumber === null ? [] : [taskLabel(taskNumber)]),
      ];
    }
    case "sub-agent":
      return ["Sub-agent"];
    case "side-thread":
      return ["Side thread"];
    default:
      return [];
  }
}

/** When its turn began, in epoch ms; null when none runs. */
export function runningSince(open: OpenThread | null): number | null {
  const seconds = (() => {
    switch (open?.kind) {
      case "thread":
        return open.thread.state === "running"
          ? open.thread.runningSince
          : null;
      case "sub-agent":
        return open.subAgent.state === "running"
          ? open.subAgent.startedAt
          : null;
      case "side-thread":
        return open.sideThread.runningSince ?? null;
      default:
        return null;
    }
  })();
  return seconds === null ? null : seconds * 1000;
}

export const isRunning = (open: OpenThread | null): boolean =>
  open?.kind === "thread"
    ? open.thread.state === "running"
    : runningSince(open) !== null;

/** What a transcript's mentions of other threads can be: the list's, and those
 * that belong to the open one. `projectId` is its own. */
export function namedThreads(
  threads: readonly RemoteThread[],
  subAgents: readonly RemoteSubAgent[],
  sideThreads: readonly RemoteSideThread[],
  projectId: string | null,
): StaticThread[] {
  return [
    ...threads.map((thread) => {
      const isOwn = thread.projectId === projectId;
      return {
        id: thread.id,
        label: thread.isBoard ? "Project thread" : threadLabel(thread),
        ...(isOwn ? {} : { project: thread.projectName ?? "No project" }),
        ...(isOwn && thread.isBoard ? { recipient: "project" } : {}),
        ...(isOwn && thread.taskNumber !== null
          ? { recipient: taskLabel(thread.taskNumber).toLowerCase() }
          : {}),
      };
    }),
    ...subAgents.map(({ id, description }) => ({ id, label: description })),
    ...sideThreads.map(({ id, title }) => ({
      id,
      label: title ?? "Side thread",
    })),
  ];
}
