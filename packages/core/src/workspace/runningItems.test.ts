import { describe, expect, it } from "vitest";
import type { BgTerminalSummary } from "../types/index.ts";
import {
  groupRunning,
  nodeIds,
  type RunningNode,
  rateLimitText,
  runningNames,
  runningSummary,
} from "./runningItems.ts";
import { dropNode, mergeLeaving, type PresentNode } from "./runningPresence.ts";
import type { SubAgentJob } from "./subAgentJob.ts";

const counts = (subAgents: number, commands: number, limited = 0) => ({
  subAgents,
  commands,
  limited,
});

describe("runningSummary", () => {
  it("names only what runs, pluralised", () => {
    expect(runningSummary(counts(0, 0))).toBe("");
    expect(runningSummary(counts(1, 0))).toBe("1 sub-agent running");
    expect(runningSummary(counts(2, 0))).toBe("2 sub-agents running");
    expect(runningSummary(counts(0, 1))).toBe("1 background terminal running");
    expect(runningSummary(counts(0, 3))).toBe("3 background terminals running");
    expect(runningSummary(counts(2, 1))).toBe(
      "2 sub-agents and 1 background terminal running",
    );
    expect(runningSummary(counts(1, 2))).toBe(
      "1 sub-agent and 2 background terminals running",
    );
  });

  it("adds the sub-agents stopped on a usage limit", () => {
    expect(runningSummary(counts(0, 0, 1))).toBe("1 sub-agent rate limited");
    expect(runningSummary(counts(1, 1, 2))).toBe(
      "1 sub-agent and 1 background terminal running · 2 sub-agents rate limited",
    );
    expect(
      runningSummary({ subAgents: 0, commands: 0, limited: 0, limitReset: 2 }),
    ).toBe("2 sub-agents were rate limited");
  });
});

it("names what runs", () => {
  expect(runningNames(counts(0, 0, 1))).toBe("");
  expect(runningNames(counts(2, 1))).toBe(
    "2 sub-agents and 1 background terminal",
  );
});

it("says when a sub-agent's limit resets, or did", () => {
  expect(rateLimitText(null, 5)).toBe("Rate limited");
  expect(rateLimitText(6000, 5000)).toMatch(/^Rate limited · resets \d/);
  expect(rateLimitText(5000, 5000)).toMatch(/^Was rate limited · reset \d/);
});

const agent = (
  id: string,
  startedAt: number,
  status: SubAgentJob["status"] = "running",
  rateLimitResetAt?: number,
): SubAgentJob => ({
  rateLimitResetAt,
  subThreadId: id,
  ownerThreadId: "thread",
  description: `task ${id}`,
  status,
  startedAt,
  model: "m",
});

const term = (
  id: string,
  threadId: string,
  startedAt: number,
  status: BgTerminalSummary["status"] = "running",
): BgTerminalSummary => ({
  id,
  threadId,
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
      "thread",
      // Newest first, as `useSubAgents` returns them.
      [agent("b", 2000), agent("a", 1000)],
      [term("t1", "a", 3), term("t2", "thread", 1), term("t3", "b", 2)],
      0,
    );
    expect(r.agents.map((g) => g.agent.subThreadId)).toEqual(["a", "b"]);
    expect(r.agents[0].commands.map((t) => t.id)).toEqual(["t1"]);
    expect(r.agents[1].commands.map((t) => t.id)).toEqual(["t3"]);
    expect(r.own.map((t) => t.id)).toEqual(["t2"]);
    expect(r.counts).toEqual({
      subAgents: 2,
      limited: 0,
      limitReset: 0,
      commands: 3,
    });
  });

  it("leaves out what no longer runs", () => {
    const r = groupRunning(
      "thread",
      [agent("a", 1000, "done"), agent("b", 2000, "error")],
      [term("t1", "thread", 1, "exited"), term("t2", "a", 2, "stopped")],
      0,
    );
    expect(r.agents).toEqual([]);
    expect(r.own).toEqual([]);
    expect(runningSummary(r.counts)).toBe("");
  });

  it("keeps a finished sub-agent whose command still runs, uncounted", () => {
    const r = groupRunning(
      "thread",
      [agent("a", 1000, "done")],
      [term("t1", "a", 1)],
      0,
    );
    expect(r.agents).toHaveLength(1);
    expect(r.agents[0].status).toBe("waiting");
    expect(r.agents[0].commands.map((t) => t.id)).toEqual(["t1"]);
    expect(r.counts).toEqual({
      subAgents: 0,
      limited: 0,
      limitReset: 0,
      commands: 1,
    });
  });

  it("keeps a sub-agent stopped on a usage limit, counted apart", () => {
    const r = groupRunning(
      "thread",
      [agent("a", 1000, "error", 5000), agent("b", 2000, "error")],
      [],
      4000,
    );
    expect(r.agents.map((g) => [g.agent.subThreadId, g.status])).toEqual([
      ["a", "limited"],
    ]);
    expect(r.counts).toEqual({
      subAgents: 0,
      limited: 1,
      limitReset: 0,
      commands: 0,
    });
  });

  it("tells a limit still in force from one that has reset", () => {
    const r = groupRunning(
      "thread",
      [agent("a", 1000, "error", 5000), agent("b", 2000, "done", 3000)],
      [],
      4000,
    );
    expect(r.agents.map((g) => g.status)).toEqual(["limited", "limited"]);
    expect(runningSummary(r.counts)).toBe(
      "1 sub-agent rate limited · 1 sub-agent was rate limited",
    );
  });

  it("lists a command of an unknown thread as the thread's own", () => {
    const r = groupRunning("thread", [], [term("t1", "gone", 1)], 0);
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
