import { describe, expect, it } from "vitest";
import type { SubAgentTask } from "../../data/subAgents";
import type { BgTerminalSummary } from "../../lib/tauriApi";
import { dropNode, mergeLeaving, type PresentNode } from "./rowPresence";
import {
  groupRunning,
  nodeIds,
  type RunningNode,
  runningSummary,
} from "./runningItems";

describe("runningSummary", () => {
  it("names only what runs, pluralised", () => {
    expect(runningSummary(0, 0)).toBe("");
    expect(runningSummary(1, 0)).toBe("1 sub-agent running");
    expect(runningSummary(2, 0)).toBe("2 sub-agents running");
    expect(runningSummary(0, 1)).toBe("1 background command running");
    expect(runningSummary(0, 3)).toBe("3 background commands running");
    expect(runningSummary(2, 1)).toBe(
      "2 sub-agents and 1 background command running",
    );
    expect(runningSummary(1, 2)).toBe(
      "1 sub-agent and 2 background commands running",
    );
  });
});

const agent = (
  id: string,
  startedAt: number,
  status: SubAgentTask["status"] = "running",
): SubAgentTask => ({
  subSessionId: id,
  parentSessionId: "chat",
  description: `task ${id}`,
  status,
  startedAt,
  model: "m",
});

const term = (
  id: string,
  sessionId: string,
  startedAt: number,
  status: BgTerminalSummary["status"] = "running",
): BgTerminalSummary => ({
  id,
  sessionId,
  command: `cmd ${id}`,
  title: null,
  cwd: "/",
  origin: "tool",
  status,
  exitCode: null,
  startedAt,
  endedAt: null,
  ptyId: null,
});

describe("groupRunning", () => {
  it("puts each command under the sub-agent that started it", () => {
    const r = groupRunning(
      "chat",
      // Newest first, as `useSubAgents` returns them.
      [agent("b", 2000), agent("a", 1000)],
      [term("t1", "a", 3), term("t2", "chat", 1), term("t3", "b", 2)],
    );
    expect(r.agents.map((g) => g.agent.subSessionId)).toEqual(["a", "b"]);
    expect(r.agents[0].commands.map((t) => t.id)).toEqual(["t1"]);
    expect(r.agents[1].commands.map((t) => t.id)).toEqual(["t3"]);
    expect(r.own.map((t) => t.id)).toEqual(["t2"]);
    expect(r.subAgentCount).toBe(2);
    expect(r.commandCount).toBe(3);
  });

  it("leaves out what no longer runs", () => {
    const r = groupRunning(
      "chat",
      [agent("a", 1000, "done"), agent("b", 2000, "error")],
      [term("t1", "chat", 1, "exited"), term("t2", "a", 2, "stopped")],
    );
    expect(r.agents).toEqual([]);
    expect(r.own).toEqual([]);
    expect(runningSummary(r.subAgentCount, r.commandCount)).toBe("");
  });

  it("keeps a finished sub-agent whose command still runs, uncounted", () => {
    const r = groupRunning(
      "chat",
      [agent("a", 1000, "done")],
      [term("t1", "a", 1)],
    );
    expect(r.agents).toHaveLength(1);
    expect(r.agents[0].isLive).toBe(false);
    expect(r.agents[0].commands.map((t) => t.id)).toEqual(["t1"]);
    expect(r.subAgentCount).toBe(0);
    expect(r.commandCount).toBe(1);
  });

  it("lists a command of an unknown session as the chat's own", () => {
    const r = groupRunning("chat", [], [term("t1", "gone", 1)]);
    expect(r.own.map((t) => t.id)).toEqual(["t1"]);
  });
});

const node = (id: string, children?: RunningNode[]): RunningNode => ({
  id,
  kind: "command",
  label: id,
  status: "running",
  startedAt: 0,
  onOpen: () => {},
  children,
});

const shape = (nodes: PresentNode[]): string[] =>
  nodes.flatMap((n) => [
    `${n.id}${n.isLeaving ? "-" : ""}`,
    ...shape(n.children ?? []).map((s) => `  ${s}`),
  ]);

describe("mergeLeaving", () => {
  it("keeps a row that left where it was, as leaving", () => {
    const kept = mergeLeaving([], [node("a"), node("b"), node("c")]);
    const next = mergeLeaving(kept, [node("a"), node("c")]);
    expect(shape(next)).toEqual(["a", "b-", "c"]);
    expect(shape(dropNode(next, "b"))).toEqual(["a", "c"]);
  });

  it("keeps a nested row's place and leaves a parent with its children", () => {
    const kept = mergeLeaving(
      [],
      [node("s1", [node("t1"), node("t2")]), node("s2", [node("t3")])],
    );
    expect(shape(mergeLeaving(kept, [node("s1", [node("t2")])]))).toEqual([
      "s1",
      "  t1-",
      "  t2",
      "s2-",
      "  t3-",
    ]);
  });

  it("doesn't treat a row that moved as leaving", () => {
    const kept = mergeLeaving([], [node("s1"), node("t1")]);
    const next = mergeLeaving(kept, [node("s1", [node("t1")])]);
    expect(shape(next)).toEqual(["s1", "  t1"]);
    expect(nodeIds(next)).toEqual(["s1", "t1"]);
  });
});
