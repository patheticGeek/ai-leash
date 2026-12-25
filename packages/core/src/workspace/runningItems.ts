import { formatClockTime } from "../text/index.ts";
import type { BgTerminalSummary } from "../types/index.ts";
import type { SubAgentJob } from "./subAgentJob.ts";

// What runs under one thread, as a hierarchy: its sub-agents, each with the
// background terminals it started, then the thread's own background terminals.
// Pure, so the wording and the grouping are tested on their own
// (`runningItems.test.ts`); `RunningTree` draws it.

// One row of a running-items tree (`RunningTree`). `startedAt` is epoch
// milliseconds.
export interface RunningNode {
  id: string;
  kind: "sub-agent" | "command";
  label: string;
  // "limited": stopped on a usage limit that resets (or reset) at
  // `resetsAt` (epoch ms), until it is continued or dismissed. "waiting": its own turn is over but
  // something it started still runs (a finished sub-agent's command), so
  // it isn't finished yet.
  status: "running" | "limited" | "waiting";
  startedAt: number;
  resetsAt?: number;
  onOpen: () => void;
  // Omitted when it can't be stopped.
  onStop?: () => void;
  // Takes it off the list (a rate-limited sub-agent that isn't needed any
  // more); omitted when it can't be.
  onDismiss?: () => void;
  children?: RunningNode[];
}

// What grouping takes of a background terminal. The phone's has less than the
// desktop's.
export type RunningCommand = Pick<
  BgTerminalSummary,
  "id" | "threadId" | "status" | "startedAt"
>;

export interface RunningGroup<T extends RunningCommand = BgTerminalSummary> {
  agent: SubAgentJob;
  // "waiting" when it is listed only for a command of its that still runs.
  status: RunningNode["status"];
  commands: T[];
}

export interface RunningItems<T extends RunningCommand = BgTerminalSummary> {
  agents: RunningGroup<T>[];
  // Commands the thread itself started (or whose sub-agent is unknown).
  own: T[];
  // What the summary line counts: running sub-agents, sub-agents stopped
  // on a usage limit (still limited, or one whose limit has since reset),
  // and every running command, the sub-agents' included.
  counts: RunningCounts;
}

export interface RunningCounts {
  subAgents: number;
  limited: number;
  // Stopped on a usage limit that has reset by now; omitted means none.
  limitReset?: number;
  commands: number;
}

function agentStatus(a: SubAgentJob): RunningNode["status"] {
  if (a.status === "running") return "running";
  return a.rateLimitResetAt != null ? "limited" : "waiting";
}

// Groups `threadId`'s running (or rate-limited) sub-agents and running
// background terminals
// (both lists as `useSubAgents`/`useBgTerminals` return them, finished ones
// included) by who started each command, oldest first, so new rows join at
// the end. `now` (epoch ms) tells a limit still in force from one that has
// reset.
export function groupRunning<T extends RunningCommand>(
  threadId: string | null,
  subAgents: SubAgentJob[],
  terminals: T[],
  now: number,
): RunningItems<T> {
  const byId = new Map(subAgents.map((a) => [a.subThreadId, a]));
  const groups = new Map<string, RunningGroup<T>>();
  for (const agent of subAgents) {
    const status = agentStatus(agent);
    if (status !== "waiting") {
      groups.set(agent.subThreadId, { agent, status, commands: [] });
    }
  }
  const own: T[] = [];
  const commands = terminals
    .filter((t) => t.status === "running")
    .sort((a, b) => a.startedAt - b.startedAt);
  for (const t of commands) {
    const agent = t.threadId === threadId ? undefined : byId.get(t.threadId);
    if (!agent) {
      own.push(t);
      continue;
    }
    let group = groups.get(agent.subThreadId);
    if (!group) {
      group = { agent, status: "waiting", commands: [] };
      groups.set(agent.subThreadId, group);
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
      limited: agents.filter(
        (g) => g.status === "limited" && !hasReset(g.agent, now),
      ).length,
      limitReset: agents.filter(
        (g) => g.status === "limited" && hasReset(g.agent, now),
      ).length,
      commands: commands.length,
    },
  };
}

// A sub-agent's usage limit has reset: it could be continued now.
function hasReset(a: SubAgentJob, now: number): boolean {
  return a.rateLimitResetAt != null && a.rateLimitResetAt <= now;
}

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

// "2 sub-agents and 1 background terminal", only naming what there is.
export function runningNames({
  subAgents,
  commands,
}: Pick<RunningCounts, "subAgents" | "commands">): string {
  const names: string[] = [];
  if (subAgents > 0) names.push(count(subAgents, "sub-agent", "sub-agents"));
  if (commands > 0) {
    names.push(count(commands, "background terminal", "background terminals"));
  }
  return names.join(" and ");
}

// "2 sub-agents and 1 background terminal running", only naming what there
// is, then "· 1 sub-agent rate limited" for those stopped on a usage limit
// still in force and "· 1 sub-agent was rate limited" for those whose limit
// has reset; "" when there's nothing. The command count includes the sub-agents' own
// commands: the expanded tree shows whose each one is.
export function runningSummary({
  subAgents,
  limited,
  limitReset = 0,
  commands,
}: RunningCounts): string {
  const running = runningNames({ subAgents, commands });
  const parts: string[] = [];
  if (running) parts.push(`${running} running`);
  if (limited > 0) {
    parts.push(`${count(limited, "sub-agent", "sub-agents")} rate limited`);
  }
  if (limitReset > 0) {
    parts.push(
      `${count(limitReset, "sub-agent", "sub-agents")} ${limitReset === 1 ? "was" : "were"} rate limited`,
    );
  }
  return parts.join(" · ");
}

/** What a sub-agent that stopped at a usage limit shows. `resetsAt`: epoch ms,
 * as `now`. */
export function rateLimitText(
  resetsAt: number | null | undefined,
  now: number,
): string {
  if (!resetsAt) return "Rate limited";
  const at = formatClockTime(resetsAt);
  return resetsAt > now
    ? `Rate limited · resets ${at}`
    : `Was rate limited · reset ${at}`;
}

// Every id in a tree, depth first.
export function nodeIds(nodes: RunningNode[]): string[] {
  return nodes.flatMap((n) => [n.id, ...nodeIds(n.children ?? [])]);
}
