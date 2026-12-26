import type { Lists } from "@ai-leash/core/remote";
import { taskLabel, threadLabel, threadTitle } from "@ai-leash/core/text";
import type { SubAgent, Thread } from "@ai-leash/core/types";
import {
  type RunningCounts,
  rateLimitText,
  runningSummary,
} from "@ai-leash/core/workspace";
import type { StaticThread } from "../thread/threadSurface";
import { projectNameOf, type ThreadStatus } from "./threadRows";

/** The thread a screen shows: one of the computer's, a side thread too, or a
 * sub-agent's. */
export type OpenThread =
  | { kind: "thread"; thread: Thread }
  | { kind: "sub-agent"; subAgent: SubAgent };

const SUB_AGENT_STATE = {
  running: { status: "running", label: "Running" },
  finished: { status: "finished", label: "Finished" },
  failed: { status: "failed", label: "Failed" },
  // A newer desktop's.
  unknown: { status: "idle", label: "Not running" },
} as const;

export const sideThreadTitle = ({ title }: Thread): string =>
  title || "Side thread";

/** How a sub-agent is doing, in words and as a thread's icon. `now`: epoch ms. */
export function subAgentState(
  { state, limitResetsAt }: SubAgent,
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
}: SubAgent): string | undefined =>
  model && effort ? `${model} (${effort})` : model || undefined;

/** What there is to say of a thread's sub-agents (`runningSummary`). */
export function subAgentCounts(
  subAgents: readonly SubAgent[],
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
  if (!open) return "Thread";
  if (open.kind === "sub-agent") return open.subAgent.description;
  const { thread } = open;
  if (thread.mainThreadId !== undefined) return sideThreadTitle(thread);
  return thread.isBoard ? "Project thread" : threadTitle(thread);
}

/** What it is, for the line under its name. */
export function openThreadPlace(
  open: OpenThread | null,
  projects: Lists["projects"],
): string[] {
  if (!open) return [];
  if (open.kind === "sub-agent") return ["Sub-agent"];
  const { thread } = open;
  if (thread.mainThreadId !== undefined) return ["Side thread"];
  const { taskNumber } = thread;
  return [
    projectNameOf(thread, projects) ?? "No project",
    ...(taskNumber === undefined ? [] : [taskLabel(taskNumber)]),
  ];
}

export const isRunning = (open: OpenThread | null): boolean =>
  open !== null &&
  (open.kind === "thread" ? open.thread : open.subAgent).state === "running";

/** When its turn began, in epoch ms; null when none runs. */
export function runningSince(open: OpenThread | null): number | null {
  if (!open || !isRunning(open)) return null;
  const seconds =
    open.kind === "thread" ? open.thread.runningSince : open.subAgent.startedAt;
  return seconds === undefined ? null : seconds * 1000;
}

/** What a transcript's mentions of other threads can be: the computer's, and
 * the sub-agents of the open one, which is in the project `projectId`. */
export function namedThreads(
  { projects, threads }: Lists,
  subAgents: readonly SubAgent[],
  projectId: string | undefined,
): StaticThread[] {
  return [
    ...threads.map((thread) => {
      const { id, isBoard, mainThreadId, taskNumber } = thread;
      if (mainThreadId !== undefined) {
        return { id, label: sideThreadTitle(thread) };
      }
      const isOwn = thread.projectId === projectId;
      return {
        id,
        label: isBoard ? "Project thread" : threadLabel(thread),
        ...(isOwn
          ? {}
          : { project: projectNameOf(thread, projects) ?? "No project" }),
        ...(isOwn && isBoard ? { recipient: "project" } : {}),
        ...(isOwn && taskNumber !== undefined
          ? { recipient: taskLabel(taskNumber).toLowerCase() }
          : {}),
      };
    }),
    ...subAgents.map(({ id, description }) => ({ id, label: description })),
  ];
}
