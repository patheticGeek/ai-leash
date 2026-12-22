import type { SubAgentSummary } from "../types/index.ts";

// One sub-agent as the UI uses it: the backend's `SubAgentSummary` with
// millisecond timestamps (the elapsed times compare against a clock in
// milliseconds) and the field names the Sub-agents tab has always used.
export interface SubAgentJob {
  subThreadId: string;
  ownerThreadId: string;
  description: string;
  status: SubAgentSummary["status"];
  startedAt: number;
  endedAt?: number;
  model: string;
  effort?: string;
  // Stopped on a usage limit that resets then (epoch ms); see
  // `SubAgentSummary.rateLimitResetAt`.
  rateLimitResetAt?: number;
}
