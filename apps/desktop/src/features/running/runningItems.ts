import type { SubAgentTask } from "../../data/subAgents";
import type { BgTerminalSummary } from "../../lib/tauriApi";

// What runs under one chat, as a hierarchy: its sub-agents, each with the
// background commands it started, then the chat's own background commands.
// Pure, so the wording and the grouping are tested on their own
// (`runningItems.test.ts`); `RunningTree` draws it.

// One row of a running-items tree (`RunningTree`). `startedAt` is epoch
// milliseconds.
export interface RunningNode {
  id: string;
  kind: "sub-agent" | "command";
  label: string;
  // "limited": stopped on a usage limit that resets at `resetsAt` (epoch
  // ms), until it is continued. "waiting": its own turn is over but
  // something it started still runs (a finished sub-agent's command), so
  // it isn't finished yet.
  status: "running" | "limited" | "waiting";
  startedAt: number;
  resetsAt?: number;
  onOpen: () => void;
  // Omitted when it can't be stopped.
  onStop?: () => void;
  children?: RunningNode[];
}

export interface RunningGroup {
  agent: SubAgentTask;
  // "waiting" when it is listed only for a command of its that still runs.
  status: RunningNode["status"];
  commands: BgTerminalSummary[];
}

export interface RunningItems {
  agents: RunningGroup[];
  // Commands the chat itself started (or whose sub-agent is unknown).
  own: BgTerminalSummary[];
  // What the summary line counts: running sub-agents, sub-agents stopped
  // on a usage limit, and every running command, the sub-agents' included.
  counts: RunningCounts;
}

export interface RunningCounts {
  subAgents: number;
  limited: number;
  commands: number;
}

// A sub-agent stopped on a limit is listed until the limit resets: then
// its parent is told to continue it (or not), and the banner has nothing
// left to wait for. The backend leaves out the limit of one that can't be
// continued, from before the app restarted.
function agentStatus(a: SubAgentTask, now: number): RunningNode["status"] {
  if (a.status === "running") return "running";
  return a.rateLimitResetAt != null && a.rateLimitResetAt > now
    ? "limited"
    : "waiting";
}

// Groups `sessionId`'s running (or rate-limited) sub-agents and running
// background commands
// (both lists as `useSubAgents`/`useBgTerminals` return them, finished ones
// included) by who started each command, oldest first, so new rows join at
// the end. `now` (epoch ms) decides which limits have reset.
export function groupRunning(
  sessionId: string | null,
  subAgents: SubAgentTask[],
  terminals: BgTerminalSummary[],
  now: number,
): RunningItems {
  const byId = new Map(subAgents.map((a) => [a.subSessionId, a]));
  const groups = new Map<string, RunningGroup>();
  for (const agent of subAgents) {
    const status = agentStatus(agent, now);
    if (status !== "waiting") {
      groups.set(agent.subSessionId, { agent, status, commands: [] });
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
      group = { agent, status: "waiting", commands: [] };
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
    counts: {
      subAgents: agents.filter((g) => g.status === "running").length,
      limited: agents.filter((g) => g.status === "limited").length,
      commands: commands.length,
    },
  };
}

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

// "2 sub-agents and 1 background command running", only naming what there
// is, then "· 1 sub-agent rate limited" for those stopped on a usage limit;
// "" when there's nothing. The command count includes the sub-agents' own
// commands: the expanded tree shows whose each one is.
export function runningSummary({
  subAgents,
  limited,
  commands,
}: RunningCounts): string {
  const running: string[] = [];
  if (subAgents > 0) running.push(count(subAgents, "sub-agent", "sub-agents"));
  if (commands > 0) {
    running.push(count(commands, "background command", "background commands"));
  }
  const parts: string[] = [];
  if (running.length > 0) parts.push(`${running.join(" and ")} running`);
  if (limited > 0) {
    parts.push(`${count(limited, "sub-agent", "sub-agents")} rate limited`);
  }
  return parts.join(" · ");
}

// Every id in a tree, depth first.
export function nodeIds(nodes: RunningNode[]): string[] {
  return nodes.flatMap((n) => [n.id, ...nodeIds(n.children ?? [])]);
}
