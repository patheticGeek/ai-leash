import type {
  RemoteSideThread,
  RemoteSubAgent,
  RemoteThread,
} from "@ai-leash/core/remote";
import { taskLabel, threadLabel, threadTitle } from "@ai-leash/core/text";
import { type RunningCounts, rateLimitText } from "@ai-leash/core/workspace";
import type { StaticThread } from "../thread/threadSurface";

/** The thread a screen shows: one of the list's, or one that belongs to one of
 * those. */
export type OpenThread =
  | { kind: "thread"; thread: RemoteThread }
  | { kind: "sub-agent"; subAgent: RemoteSubAgent }
  | { kind: "side-thread"; sideThread: RemoteSideThread };

const SUB_AGENT_STATE = {
  running: { variant: "accent", label: "Running" },
  finished: { variant: "success", label: "Finished" },
  failed: { variant: "error", label: "Failed" },
} as const;

/** How a sub-agent is doing, in words and as a dot. `now`: epoch ms. */
export function subAgentState(
  { state, limitResetsAt }: RemoteSubAgent,
  now: number,
): { variant: "accent" | "success" | "error" | "warning"; label: string } {
  return state !== "running" && limitResetsAt
    ? { variant: "warning", label: rateLimitText(limitResetsAt * 1000, now) }
    : SUB_AGENT_STATE[state];
}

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

/** The bar's two lines. `now`: epoch ms. */
export function openThreadTitle(
  open: OpenThread | null,
  now: number,
): {
  title: string;
  subtitle?: string;
} {
  switch (open?.kind) {
    case "thread": {
      const { thread } = open;
      const about = [
        thread.projectName ?? "No project",
        thread.taskNumber !== null && taskLabel(thread.taskNumber),
      ];
      return {
        title: thread.isBoard ? "Project thread" : threadTitle(thread),
        subtitle: about.filter(Boolean).join(" · "),
      };
    }
    case "sub-agent": {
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
    case "side-thread":
      return {
        title: open.sideThread.title ?? "Side thread",
        subtitle: "Side thread",
      };
    default:
      return { title: "Thread" };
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
