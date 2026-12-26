import type { Lists } from "@ai-leash/core/remote";
import { taskLabel, threadLabel, threadTitle } from "@ai-leash/core/text";
import type { SubAgent, Thread } from "@ai-leash/core/types";
import { type RunningCounts, rateLimitText } from "@ai-leash/core/workspace";
import type { StaticThread } from "../thread/threadSurface";
import { projectNameOf } from "./threadRows";

/** The thread a screen shows: one of the computer's, a side thread too, or a
 * sub-agent's. */
export type OpenThread =
  | { kind: "thread"; thread: Thread }
  | { kind: "sub-agent"; subAgent: SubAgent };

const SUB_AGENT_STATE = {
  running: { variant: "accent", label: "Running" },
  finished: { variant: "success", label: "Finished" },
  failed: { variant: "error", label: "Failed" },
  // A newer desktop's.
  unknown: { variant: "neutral", label: "Not running" },
} as const;

export const sideThreadTitle = ({ title }: Thread): string =>
  title || "Side thread";

export const isRunning = (open: OpenThread): boolean =>
  (open.kind === "thread" ? open.thread : open.subAgent).state === "running";

/** How a sub-agent is doing, in words and as a dot. `now`: epoch ms. */
export function subAgentState(
  { state, limitResetsAt }: SubAgent,
  now: number,
): {
  variant: (typeof SUB_AGENT_STATE)[SubAgent["state"]]["variant"] | "warning";
  label: string;
} {
  return state !== "running" && limitResetsAt
    ? { variant: "warning", label: rateLimitText(limitResetsAt * 1000, now) }
    : SUB_AGENT_STATE[state];
}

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

/** The bar's two lines. `now`: epoch ms. */
export function openThreadTitle(
  open: OpenThread | null,
  projects: Lists["projects"],
  now: number,
): {
  title: string;
  subtitle?: string;
} {
  if (!open) return { title: "Thread" };
  if (open.kind === "sub-agent") {
    const { description, model, effort } = open.subAgent;
    const about = [
      "Sub-agent",
      subAgentState(open.subAgent, now).label,
      model && (effort ? `${model} (${effort})` : model),
    ];
    return {
      title: description,
      subtitle: about.filter(Boolean).join(" · "),
    };
  }
  const { thread } = open;
  if (thread.mainThreadId !== undefined) {
    return { title: sideThreadTitle(thread), subtitle: "Side thread" };
  }
  const about = [
    projectNameOf(thread, projects) ?? "No project",
    thread.taskNumber !== undefined && taskLabel(thread.taskNumber),
  ];
  return {
    title: thread.isBoard ? "Project thread" : threadTitle(thread),
    subtitle: about.filter(Boolean).join(" · "),
  };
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
