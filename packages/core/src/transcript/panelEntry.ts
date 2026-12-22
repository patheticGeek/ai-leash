// A transcript's entries as a thread's view holds them: `threadEntries`'
// `Entry`, plus the sub-agents a tool call spawned (`threadStreams.ts` in the
// desktop app keeps a list of these per open thread).

import type { Entry } from "./threadEntries.ts";

export interface SubAgentThread {
  subThreadId: string;
  description: string;
  // Just what it started with (its prompt): the live transcript is the
  // store's `subAgentThreads[subThreadId]`, which its stream updates —
  // not this, so a sub-agent's chunks don't touch the parent's `entries`.
  entries: Entry[];
}

// Extends the shared `ToolEntry` shape with UI-only nesting for subAgents
// spawned by this specific tool call — not part of the shared type since
// sub-agents can't themselves spawn further subAgents, so their own entries
// (`SubAgentThread.entries` above) never need this.
export type PanelEntry =
  | Exclude<Entry, { kind: "tool" }>
  | (Extract<Entry, { kind: "tool" }> & { subAgents?: SubAgentThread[] });

export type EntriesUpdate = (prev: PanelEntry[]) => PanelEntry[];
