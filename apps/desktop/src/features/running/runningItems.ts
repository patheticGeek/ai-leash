import type { SubAgentTask } from "../../data/subAgents";
import type { BgTerminalSummary } from "../../lib/tauriApi";

// What runs under one chat, as a hierarchy: its sub-agents, each with the
// background commands it started, then the chat's own background commands.
// Pure, so the wording and the grouping are tested on their own
// (`runningItems.test.ts`); `RunningTree` draws it.

// One row of a running-items tree (`RunningTree`). `startedAt`/`resumesAt`
// are epoch milliseconds.
export interface RunningNode {
  id: string;
  kind: "sub-agent" | "command";
  label: string;
  // "done": no longer running itself, shown only because something it
  // started still is (a finished sub-agent's command).
  status: "running" | "paused" | "done";
  startedAt: number;
  // A paused row's resume time ("Paused · resumes 3:05 PM").
  resumesAt?: number;
  onOpen: () => void;
  // Omitted when it can't be stopped.
  onStop?: () => void;
  children?: RunningNode[];
}

export interface RunningGroup {
  agent: SubAgentTask;
  // Whether the sub-agent itself still runs; false when it is listed only
  // for a command of its that does.
  isLive: boolean;
  commands: BgTerminalSummary[];
}

export interface RunningItems {
  agents: RunningGroup[];
  // Commands the chat itself started (or whose sub-agent is unknown).
  own: BgTerminalSummary[];
  // What the summary line counts: live sub-agents, and every running
  // command, the sub-agents' included.
  subAgentCount: number;
  commandCount: number;
}

const isLiveAgent = (a: SubAgentTask) => a.status === "running";

// Groups `sessionId`'s running sub-agents and running background commands
// (both lists as `useSubAgents`/`useBgTerminals` return them, finished ones
// included) by who started each command, oldest first, so new rows join at
// the end.
export function groupRunning(
  sessionId: string | null,
  subAgents: SubAgentTask[],
  terminals: BgTerminalSummary[],
): RunningItems {
  const byId = new Map(subAgents.map((a) => [a.subSessionId, a]));
  const groups = new Map<string, RunningGroup>();
  for (const agent of subAgents) {
    if (isLiveAgent(agent)) {
      groups.set(agent.subSessionId, { agent, isLive: true, commands: [] });
    }
  }
  const own: BgTerminalSummary[] = [];
  const commands = terminals
    .filter((t) => t.status === "running")
    .sort((a, b) => a.startedAt - b.startedAt);
  for (const t of commands) {
    const agent = t.sessionId === sessionId ? undefined : byId.get(t.sessionId);
    if (!agent) {
      own.push(t);
      continue;
    }
    let group = groups.get(agent.subSessionId);
    if (!group) {
      group = { agent, isLive: false, commands: [] };
      groups.set(agent.subSessionId, group);
    }
    group.commands.push(t);
  }
  const agents = [...groups.values()].sort(
    (a, b) => a.agent.startedAt - b.agent.startedAt,
  );
  return {
    agents,
    own,
    subAgentCount: agents.filter((g) => g.isLive).length,
    commandCount: commands.length,
  };
}

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

// "2 sub-agents and 1 background command running", only naming what there
// is; "" when nothing runs. The command count includes the sub-agents' own
// commands: the expanded tree shows whose each one is.
export function runningSummary(
  subAgentCount: number,
  commandCount: number,
): string {
  const parts: string[] = [];
  if (subAgentCount > 0) {
    parts.push(count(subAgentCount, "sub-agent", "sub-agents"));
  }
  if (commandCount > 0) {
    parts.push(
      count(commandCount, "background command", "background commands"),
    );
  }
  return parts.length > 0 ? `${parts.join(" and ")} running` : "";
}

// Every id in a tree, depth first.
export function nodeIds(nodes: RunningNode[]): string[] {
  return nodes.flatMap((n) => [n.id, ...nodeIds(n.children ?? [])]);
}
