import type { Mentioned } from "../text/mentionChips.ts";
import type {
  Attachment,
  ItemId,
  ThreadItem,
  TurnReport,
} from "../types/generated/host.ts";
import type {
  AgentSwitch,
  PanelEntry,
  TextEntry,
  TurnFigures,
} from "./panelEntry.ts";

export type ItemOf<Type extends ThreadItem["type"]> = Extract<
  ThreadItem,
  { type: Type }
>;

export function entryId({ messageId, part }: ItemId): string {
  return `${messageId}.${part}`;
}

// Below 0: `a` comes before `b`.
export function compareItems(a: ItemId, b: ItemId): number {
  return a.messageId - b.messageId || a.part - b.part;
}

// A message the user sent that the host hasn't saved yet: shown at the end from
// the moment it's sent.
export interface PendingMessage {
  // Sent with it; the item it becomes has the same.
  clientId: string;
  text: string;
  attachments: Attachment[];
  // What its tokens name, as the app knew it when it was sent
  // (`mentionedIn`): its chips until the host's copy is there.
  mentioned?: Mentioned;
  // In ms.
  time: number;
}

export function pendingEntry(message: PendingMessage): TextEntry {
  const { clientId, text, attachments, mentioned = {}, time } = message;
  const { files, threads, terminals, browsers, tasks } = mentioned;
  return {
    kind: "text",
    role: "user",
    id: clientId,
    content: text,
    time,
    ...(files ? { mentions: files } : {}),
    ...(threads ? { threads } : {}),
    ...(terminals ? { terminals } : {}),
    ...(browsers ? { browsers } : {}),
    ...(tasks ? { tasks } : {}),
    ...(attachments.length > 0 ? { attachments } : {}),
  };
}

function turnFigures(
  report: TurnReport | undefined,
  seconds: number | undefined,
): { turn?: TurnFigures } {
  if (!report && seconds === undefined) return {};
  return {
    turn: {
      ...(report ? { report } : {}),
      ...(seconds === undefined ? {} : { seconds }),
    },
  };
}

// What an item shows, or null for one that shows nothing: a reply that has no
// text yet, a plan that's gone, or what a newer host has and this app doesn't
// know. The same for one that was read back and one that's being written.
export function entryOf(item: ThreadItem): PanelEntry | null {
  const id = entryId(item.id);
  const time = item.at * 1000;
  switch (item.type) {
    case "user": {
      const { files, threads, terminals, browsers, tasks } = item;
      const { attachments, fromThreadId } = item;
      return {
        kind: "text",
        role: "user",
        id: item.clientId ?? id,
        content: item.text,
        time,
        ...(files ? { mentions: files } : {}),
        ...(threads ? { threads } : {}),
        ...(terminals ? { terminals } : {}),
        ...(browsers ? { browsers } : {}),
        ...(tasks ? { tasks } : {}),
        ...(attachments ? { attachments } : {}),
        ...(fromThreadId ? { from: fromThreadId } : {}),
        ...turnFigures(item.report, item.turnSeconds),
      };
    }
    case "turn_start":
      return {
        kind: "turn_start",
        id,
        time,
        ...turnFigures(item.report, item.turnSeconds),
      };
    case "reply": {
      const { text, attachments } = item;
      if (!text && !attachments?.length) return null;
      return {
        kind: "text",
        role: "assistant",
        id,
        content: text,
        time,
        ...(attachments ? { attachments } : {}),
      };
    }
    case "thinking":
      return item.text
        ? { kind: "thinking", id, content: item.text, done: true }
        : null;
    case "tool": {
      const { call, result, output, subAgents } = item;
      return {
        kind: "tool",
        id,
        name: call.name,
        args: call.arguments,
        ...(call.kind ? { toolKind: call.kind } : {}),
        ...(call.locations ? { locations: call.locations } : {}),
        ...(call.diff ? { diff: call.diff } : {}),
        ...(result === undefined ? {} : { result }),
        ...(output === undefined ? {} : { liveOutput: output }),
        ...(subAgents ? { subAgents } : {}),
      };
    }
    case "note": {
      const { text, fromThreadId, notice } = item;
      return {
        kind: "note",
        id,
        content: text,
        time,
        ...(fromThreadId ? { from: fromThreadId } : {}),
        ...(notice && notice !== "unknown" ? { notice } : {}),
      };
    }
    case "status":
      return { kind: "status", id, content: item.text };
    case "plan":
      return item.plan && item.plan.kind !== "unknown"
        ? { kind: "plan", id, plan: item.plan }
        : null;
    case "compaction":
      return {
        kind: "compaction",
        id,
        time,
        ...(item.summary ? { summary: item.summary } : {}),
      };
    case "agent_switch": {
      const { from, to, handoff, note, error } = item;
      return {
        kind: "agent_switch",
        id,
        time,
        change: {
          from,
          to,
          ...(handoff ? { handoff } : {}),
          ...(note ? { note } : {}),
          ...(error ? { error } : {}),
        },
      };
    }
    default:
      return null;
  }
}

// An agent switch's divider text: "Claude Code · Opus → GitHub Copilot ·
// Auto", then, while the previous agent writes the new one a handoff note,
// "Generating handoff…", or that the new agent started without the
// earlier thread when that failed.
export function agentSwitchLabel(change: AgentSwitch): string {
  const side = (s: AgentSwitch["from"]) =>
    s.model ? `${s.agent} · ${s.model}` : s.agent;
  const label = `${side(change.from)} → ${side(change.to)}`;
  switch (change.handoff) {
    case "generating":
      return `${label} · Generating handoff…`;
    case "handed_off":
      return change.note ? `${label} · Handoff note` : label;
    case "failed":
      return `${label} · Started without the earlier thread`;
    default:
      return label;
  }
}

export function isToolError(result: string | undefined): boolean {
  return result?.startsWith("Error:") ?? false;
}
