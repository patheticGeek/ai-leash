import type { GitWorktree, SubAgent } from "../types/index.ts";

// One sub-agent as the UI uses it: the host's `SubAgent` with millisecond
// timestamps (the elapsed times compare against a clock in milliseconds) and
// the names the Sub-agents tab has always used.
export interface SubAgentJob {
  subThreadId: string;
  ownerThreadId: string;
  description: string;
  status: "running" | "done" | "error";
  startedAt: number;
  endedAt?: number;
  model: string;
  effort?: string;
  // Stopped on a usage limit that resets then, while it waits for that.
  rateLimitResetAt?: number;
  // Where it works, when that isn't where its thread does.
  worktree?: GitWorktree;
}

const ms = (seconds: number | undefined) =>
  seconds === undefined ? undefined : seconds * 1000;

export function subAgentJob(agent: SubAgent): SubAgentJob {
  return {
    subThreadId: agent.id,
    ownerThreadId: agent.ownerThreadId,
    description: agent.description,
    status:
      agent.state === "running"
        ? "running"
        : agent.state === "failed"
          ? "error"
          : "done",
    startedAt: agent.startedAt * 1000,
    endedAt: ms(agent.finishedAt),
    model: agent.model,
    effort: agent.effort,
    rateLimitResetAt: ms(agent.limitResetsAt),
    worktree: agent.worktree,
  };
}
