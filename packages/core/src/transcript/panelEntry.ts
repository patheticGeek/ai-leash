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

// What stays of a transcript when its last message is sent once more: all up
// to that message.
export function untilLastMessage(entries: PanelEntry[]): PanelEntry[] {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.kind === "text" && entry.role === "user") {
      return entries.slice(0, i + 1);
    }
  }
  return entries;
}
