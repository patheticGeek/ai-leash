// A transcript's entries, as the views show them: one per item of the thread
// (`entryOf` in `threadEntries.ts`), saved or still being written.

import type {
  AgentSide,
  Attachment,
  Handoff,
  Plan,
  StartedSubAgent,
  TabMention,
  TaskNotice,
  TurnReport,
} from "../types/generated/host.ts";

interface EntryBase {
  // The item's name in its thread, or what its sender calls a message
  // (`PendingMessage`): the same from the moment it's shown, whatever comes
  // before or after it.
  id: string;
}

// What a turn added up to, on what opened it, once it's over.
export interface TurnFigures {
  report?: TurnReport;
  seconds?: number;
}

export interface TextEntry extends EntryBase {
  kind: "text";
  role: "user" | "assistant";
  content: string;
  // In ms, as all the times here.
  time: number;
  // A user-role message another thread sent (a task's thread or the
  // project thread), rather than one the user typed.
  from?: string;
  // Files/folders the message `@`-mentioned (user messages only): chips.
  mentions?: string[];
  // The threads it mentioned (`@thread:<handle>`, user messages only), by full
  // id: chips where the text names them.
  threads?: string[];
  // The terminals, Browser tabs and tasks it mentioned (`@terminal:`,
  // `@browser:`, `@task:`, user messages only): chips where the text names them.
  terminals?: TabMention[];
  browsers?: TabMention[];
  tasks?: TabMention[];
  // Files the user attached to it, or images an agent sent in its reply.
  attachments?: Attachment[];
  // On a message that opened a turn (user role). Shown at the turn's end, not
  // here (`turnFigurePlacement`).
  turn?: TurnFigures;
}

// A note another thread left without waking this one: a task's
// update the project thread isn't following, say. See `board::messaging`.
export interface NoteEntry extends EntryBase {
  kind: "note";
  from?: string;
  content: string;
  time: number;
  // A follow event about the task thread `from`, shown as "You started Task
  // 85" rather than as a note.
  notice?: TaskNotice;
}

export interface ThinkingEntry extends EntryBase {
  kind: "thinking";
  content: string;
  // False while it's being written.
  done: boolean;
}

export interface ToolEntry extends EntryBase {
  kind: "tool";
  name: string;
  args: unknown;
  result?: string;
  // What the call has output so far while it runs, shown until its result
  // replaces it; never stored.
  liveOutput?: string;
  // An ACP call's tool kind (`read`, `edit`, `execute`, …) and the files
  // it's about; absent for native tools.
  toolKind?: string;
  locations?: string[];
  // What it changed, as a git patch of every file (`patchFiles`).
  diff?: string;
  // The sub-agents it started, each with a thread of its own.
  subAgents?: StartedSubAgent[];
}

// A status line an agent sent mid-turn rather than reply text (a notice,
// say), see `acp/mapping.rs`. Shown as a row of the turn's activity, like
// a tool call.
export interface StatusEntry extends EntryBase {
  kind: "status";
  content: string;
}

// The agent's plan: a checklist, or a proposal with its approval. One per plan
// id per turn, updated in place as it changes.
export interface PlanEntry extends EntryBase {
  kind: "plan";
  plan: Plan;
}

// The agent started a turn of its own, with no prompt (Claude Code picking
// up a background task it was waiting on). Not shown: it starts a new turn in
// the transcript's grouping (`entryGrouping.ts`), so that turn gets its own
// fold and time.
export interface TurnStartEntry extends EntryBase {
  kind: "turn_start";
  time: number;
  turn?: TurnFigures;
}

// The context was compacted: the agent's own compaction, or the native
// "/compact". Shown as a divider across the transcript, with Show for the
// summary the agent kept when it says.
export interface CompactionEntry extends EntryBase {
  kind: "compaction";
  summary?: string;
  time: number;
}

export interface AgentSwitch {
  from: AgentSide;
  to: AgentSide;
  // How the new agent got the earlier thread, once that's known.
  handoff?: Handoff;
  // What the previous one wrote for it, or why it didn't.
  note?: string;
  error?: string;
}

// The thread moved to another agent between turns (`thread::agent_switch`): a
// divider across the transcript saying who and which model before and after.
export interface AgentSwitchEntry extends EntryBase {
  kind: "agent_switch";
  change: AgentSwitch;
  time: number;
}

export type PanelEntry =
  | TextEntry
  | ThinkingEntry
  | ToolEntry
  | NoteEntry
  | StatusEntry
  | PlanEntry
  | TurnStartEntry
  | CompactionEntry
  | AgentSwitchEntry;
