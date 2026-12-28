import { describe, expect, it } from "vitest";
import {
  GROUP_MIN,
  groupActivity,
  groupEntries,
  hiddenSteps,
  isBackgroundResult,
  isBrowserCall,
  isOutgoing,
  isOutgoingMessage,
  isSubAgentEntry,
  isSubAgentMessage,
  isSubAgentResult,
  isTerminalExit,
  placeMessageInOpenWork,
  toRows,
  turnFigurePlacement,
  visibleFinalChunks,
} from "./entryGrouping.ts";
import type { PanelEntry, TurnFigures } from "./panelEntry.ts";

// Every entry gets an id of its own; `numbered` is for the tests that read
// them.
let lastId = 0;
const id = () => `e${++lastId}`;
const numbered = (entries: PanelEntry[]): PanelEntry[] =>
  entries.map((entry, i) => ({ ...entry, id: String(i) }));

const user = (content = "hi", turn?: TurnFigures): PanelEntry => ({
  kind: "text",
  id: id(),
  ...(turn ? { turn } : {}),
  role: "user",
  content,
  time: 0,
});
const reply = (content = "done"): PanelEntry => ({
  kind: "text",
  id: id(),
  role: "assistant",
  content,
  time: 0,
});
const tool = (name = "read_file"): PanelEntry => ({
  kind: "tool",
  id: id(),
  name,
  args: {},
});
const done = (name = "read_file"): PanelEntry => ({
  kind: "tool",
  id: id(),
  name,
  args: {},
  result: "ok",
});
const thinking = (): PanelEntry => ({
  kind: "thinking",
  id: id(),
  content: "hmm",
  done: true,
});

describe("groupActivity", () => {
  it("makes a lone step a group of one", () => {
    expect(groupActivity([user(), tool(), reply()])).toEqual([
      { kind: "single", index: 0 },
      { kind: "activitygroup", indices: [1] },
      { kind: "single", index: 2 },
    ]);
  });

  it("groups every run of consecutive steps, short or long", () => {
    expect(
      groupActivity([thinking(), tool(), reply(), tool(), tool(), tool()]),
    ).toEqual([
      { kind: "activitygroup", indices: [0, 1] },
      { kind: "single", index: 2 },
      { kind: "activitygroup", indices: [3, 4, 5] },
    ]);
  });

  it("splits runs at a sub-agent start, which is never grouped", () => {
    expect(
      groupActivity([tool(), tool("spawn_sub_agent"), tool(), tool()]),
    ).toEqual([
      { kind: "activitygroup", indices: [0] },
      { kind: "single", index: 1 },
      { kind: "activitygroup", indices: [2, 3] },
    ]);
  });

  it("only groups the given indices", () => {
    expect(groupActivity([tool(), tool(), tool()], [1, 2])).toEqual([
      { kind: "activitygroup", indices: [1, 2] },
    ]);
  });

  it("keeps a growing run's item, so its group stays the same one", () => {
    const entries: PanelEntry[] = [user()];
    for (let n = 1; n <= 4; n++) {
      entries.push(tool(`t${n}`));
      const items = groupActivity(entries);
      expect(items[1]).toMatchObject({ kind: "activitygroup" });
      expect(items[1]).toHaveProperty("indices.0", 1);
    }
  });
});

describe("hiddenSteps", () => {
  it("hides nothing below GROUP_MIN steps", () => {
    expect(GROUP_MIN).toBe(3);
    expect(hiddenSteps(1)).toBe(0);
    expect(hiddenSteps(2)).toBe(0);
  });

  it("hides all but the latest from GROUP_MIN steps on", () => {
    expect(hiddenSteps(3)).toBe(2);
    expect(hiddenSteps(7)).toBe(6);
  });
});

describe("toRows", () => {
  it("keeps the assistant row's key while its turn grows and folds", () => {
    const all = numbered([user(), tool(), tool(), tool(), reply()]);
    const entries = all.slice(0, 1);
    const keys: string[] = [];
    for (const entry of all.slice(1)) {
      entries.push(entry);
      keys.push(toRows(entries, groupEntries(entries, true, true))[1].key);
    }
    // The finished turn: its work is now a `work` fold, not an activity run.
    const done = groupEntries(entries, false, true);
    expect(done[1]).toMatchObject({ kind: "work" });
    keys.push(toRows(entries, done)[1].key);
    expect(new Set(keys)).toEqual(new Set(["1"]));
  });

  it("starts a new assistant row after each user message", () => {
    const entries = numbered([
      user(),
      tool(),
      reply(),
      user(),
      tool(),
      reply(),
    ]);
    const rows = toRows(entries, groupEntries(entries, false, true));
    expect(rows.map((r) => [r.kind, r.key])).toEqual([
      ["user", "0"],
      ["assistant", "1"],
      ["user", "3"],
      ["assistant", "4"],
    ]);
  });
});

describe("outgoing messages", () => {
  it("are our send_message under any agent's name for it, and nothing else", () => {
    for (const name of [
      "send_message",
      "mcp__ai-leash__send_message",
      "ai-leash: send_message",
      "ai-leash-send_message",
      "send_message (MCP)",
    ]) {
      expect(isOutgoingMessage(tool(name)), name).toBe(true);
    }
    for (const name of [
      "Load mcp__ai-leash__update_task, mcp__ai-leash__send_message",
      "send_messages",
      "resend_message",
    ]) {
      expect(isOutgoingMessage(tool(name)), name).toBe(false);
    }
    expect(isSubAgentEntry(tool("mcp__ai-leash__spawn_sub_agent"))).toBe(true);
    expect(isSubAgentEntry(tool("spawn_sub_agent (MCP)"))).toBe(true);
    expect(isSubAgentResult(tool("sub_agent_result"))).toBe(true);
    expect(
      isSubAgentEntry(tool("Load mcp__ai-leash__spawn_sub_agent, x")),
    ).toBe(false);
  });

  it("are never grouped with other steps", () => {
    expect(
      groupActivity([tool(), tool("mcp__ai-leash__send_message"), tool()]),
    ).toEqual([
      { kind: "activitygroup", indices: [0] },
      { kind: "single", index: 1 },
      { kind: "activitygroup", indices: [2] },
    ]);
  });

  it("follow a finished turn's one fold, before its reply", () => {
    const entries = [
      user(),
      tool(),
      tool("send_message"),
      tool("spawn_sub_agent"),
      thinking(),
      reply(),
    ];
    expect(groupEntries(entries, false, true)).toEqual([
      { kind: "single", index: 0 },
      { kind: "work", indices: [1, 4], replyIndex: 5 },
      { kind: "single", index: 2 },
      { kind: "single", index: 3 },
      { kind: "single", index: 5 },
    ]);
  });

  it("stay on show in the turn still running", () => {
    const entries = [user(), tool(), reply("looking"), tool("send_message")];
    expect(groupEntries(entries, true, true)).toEqual([
      { kind: "single", index: 0 },
      { kind: "activitygroup", indices: [1], live: 0 },
      { kind: "single", index: 3 },
      { kind: "single", index: 2 },
    ]);
  });

  it("end a finished turn that sends one last", () => {
    const entries = [user(), tool(), reply("sending"), tool("send_message")];
    expect(groupEntries(entries, false, true)).toEqual([
      { kind: "single", index: 0 },
      { kind: "work", indices: [1], replyIndex: 2 },
      { kind: "single", index: 2 },
      { kind: "single", index: 3 },
    ]);
    const silent = [user(), tool(), tool("ai-leash: send_message")];
    expect(groupEntries(silent, false, true)).toEqual([
      { kind: "single", index: 0 },
      { kind: "work", indices: [1], replyIndex: null },
      { kind: "single", index: 2 },
    ]);
  });

  it("tell a call of the browser tools by any of its names", () => {
    for (const name of [
      "browser_click",
      "mcp__ai-leash__browser_take_screenshot",
      "ai-leash: browser_navigate",
      "browser_snapshot (MCP)",
    ]) {
      expect(isBrowserCall(tool(name)), name).toBe(true);
    }
    expect(isBrowserCall(tool("Load mcp__ai-leash__browser_click"))).toBe(
      false,
    );
  });

  it("include a message continuing a sub-agent, outside the fold", () => {
    for (const name of [
      "message_sub_agent",
      "mcp__ai-leash__message_sub_agent",
      "ai-leash: message_sub_agent",
    ]) {
      expect(isSubAgentMessage(tool(name)), name).toBe(true);
      expect(isOutgoing(tool(name)), name).toBe(true);
    }
    expect(
      isSubAgentMessage(tool("Load mcp__ai-leash__message_sub_agent")),
    ).toBe(false);
    const entries = [user(), tool(), tool("message_sub_agent")];
    expect(groupEntries(entries, false, true)).toEqual([
      { kind: "single", index: 0 },
      { kind: "work", indices: [1], replyIndex: null },
      { kind: "single", index: 2 },
    ]);
  });

  it("are only our tools, not a command or search that names them", () => {
    for (const name of [
      "send_message",
      "mcp__ai-leash__send_message",
      "ai-leash: send_message",
      "ai-leash-send_message",
      "send_message (MCP)",
    ]) {
      expect(isOutgoingMessage(tool(name))).toBe(true);
    }
    for (const name of [
      '`grep -n "fn send_message" board/messaging.rs`',
      "Searching for 'spawn_sub_agent'",
      "Load mcp__ai-leash__spawn_sub_agent",
      "Read src-tauri/src/tools/sub_agent_tools.rs",
    ]) {
      expect(isOutgoing(tool(name))).toBe(false);
      expect(isSubAgentEntry(tool(name))).toBe(false);
    }
  });
});

describe("the turn still running", () => {
  it("shows every tool running over its latest message, under the rest", () => {
    const entries = [
      user(),
      thinking(),
      done(),
      reply("looking"),
      done(),
      reply("found it"),
      done(),
      tool("a"),
      tool("b"),
      tool("c"),
    ];
    expect(groupEntries(entries, true, true)).toEqual([
      { kind: "single", index: 0 },
      {
        kind: "work",
        indices: [1, 2, 3, 4, 6],
        replyIndex: null,
        isRunning: true,
        start: 1,
      },
      { kind: "activitygroup", indices: [7, 8, 9], live: 0 },
      { kind: "single", index: 5 },
    ]);
  });

  it("shows the step just done until the next one starts", () => {
    const entries = [user(), done(), reply("looking"), done(), done()];
    expect(groupEntries(entries, true, true)).toEqual([
      { kind: "single", index: 0 },
      {
        kind: "work",
        indices: [1, 3],
        replyIndex: null,
        isRunning: true,
        start: 1,
      },
      { kind: "activitygroup", indices: [4], live: 0 },
      { kind: "single", index: 2 },
    ]);
  });

  it("shows only the message while one is written", () => {
    const entries = [user(), done(), reply("looking"), done(), reply("so")];
    expect(groupEntries(entries, true, true)).toEqual([
      { kind: "single", index: 0 },
      {
        kind: "work",
        indices: [1, 2, 3],
        replyIndex: null,
        isRunning: true,
        start: 1,
      },
      { kind: "single", index: 4 },
    ]);
  });

  it("keeps its row's key when it began with something sent", () => {
    const entries = numbered([user(), tool("spawn_sub_agent"), done(), tool()]);
    const items = groupEntries(entries, true, true);
    expect(items[1]).toMatchObject({ kind: "work", indices: [2] });
    expect(toRows(entries, items)[1].key).toBe("1");
  });

  it("keeps its fold's start when the message it opened with joins it", () => {
    const entries = [user(), reply("on it"), done(), done()];
    const start = (e: PanelEntry[], sending: boolean) => {
      const work = groupEntries(e, sending, true).find(
        (item) => item.kind === "work",
      );
      return work?.kind === "work" && (work.start ?? work.indices[0]);
    };
    expect(start(entries, true)).toBe(1);
    expect(start([...entries, reply("found it")], true)).toBe(1);
    expect(start([...entries, reply("found it")], false)).toBe(1);
  });

  it("shows one message when a compaction splits it", () => {
    const compaction: PanelEntry = { kind: "compaction", id: id(), time: 0 };
    const entries = [user(), reply("one"), done(), compaction, done()];
    // nothing said since: the message from before it is still the latest
    expect(groupEntries(entries, true, true)).toContainEqual({
      kind: "single",
      index: 1,
    });
    expect(
      groupEntries([...entries, reply("two"), tool()], true, true),
    ).toEqual([
      { kind: "single", index: 0 },
      {
        kind: "work",
        indices: [1, 2],
        replyIndex: null,
        isRunning: true,
        start: 1,
      },
      { kind: "single", index: 3 },
      {
        kind: "work",
        indices: [4],
        replyIndex: null,
        isRunning: true,
        start: 4,
      },
      { kind: "activitygroup", indices: [6], live: 0 },
      { kind: "single", index: 5 },
    ]);
  });

  it("puts the message back among the steps once they're open", () => {
    const entries = numbered([
      user(),
      done(),
      reply("looking"),
      done(),
      tool("a"),
    ]);
    const items = groupEntries(entries, true, true);
    expect(placeMessageInOpenWork(entries, items, new Set())).toBe(items);
    expect(placeMessageInOpenWork(entries, items, new Set(["1"]))).toEqual([
      { kind: "single", index: 0 },
      {
        kind: "work",
        indices: [1, 2, 3],
        replyIndex: null,
        isRunning: true,
        start: 1,
      },
      { kind: "activitygroup", indices: [4], live: 0 },
    ]);
  });

  it("puts it right under open steps that all came before it", () => {
    const entries = numbered([user(), done(), reply("looking"), tool("a")]);
    const items = groupEntries(entries, true, true);
    const [first, work, running, message] = items;
    expect(message).toEqual({ kind: "single", index: 2 });
    expect(placeMessageInOpenWork(entries, items, new Set(["1"]))).toEqual([
      first,
      work,
      message,
      running,
    ]);
  });

  it("keeps the message last as steps come and go", () => {
    const steps = [user(), done(), reply("looking"), tool("a"), tool("b")];
    for (const entries of [
      steps.slice(0, 3),
      steps.slice(0, 4),
      steps,
      [...steps.slice(0, 3), done(), done(), thinking()],
    ]) {
      expect(groupEntries(entries, true, true).at(-1)).toEqual({
        kind: "single",
        index: 2,
      });
    }
  });

  it("shows every step with folding off", () => {
    const entries = [user(), done(), reply("looking"), tool()];
    expect(groupEntries(entries, true, false)).toEqual(groupActivity(entries));
  });
});

describe("visibleFinalChunks", () => {
  it("marks only each reply group's last chunk", () => {
    const entries = [user(), reply(), tool(), reply(), user(), reply()];
    expect([...visibleFinalChunks(entries, false)].sort()).toEqual([3, 5]);
  });

  it("hides the trailing group's footer while sending", () => {
    const entries = [user(), reply(), user(), reply(), tool()];
    expect([...visibleFinalChunks(entries, true)]).toEqual([1]);
  });

  it("shows a closed group's footer even while a new turn sends", () => {
    const entries = [user(), reply(), user()];
    expect([...visibleFinalChunks(entries, true)]).toEqual([1]);
  });
});

describe("a turn the agent started on its own", () => {
  const turnStart = (): PanelEntry => ({
    kind: "turn_start",
    id: id(),
    time: 0,
  });
  const status = (): PanelEntry => ({
    kind: "status",
    id: id(),
    content: "done",
  });

  it("folds apart from the turn before, each with its own reply", () => {
    // you · [run in background] started · "Background task completed" ·
    // (Claude's own) [read] it finished: the status comes before the turn
    // it starts, and stays on show under the reply before it.
    const entries = [
      user(),
      tool(),
      reply("started"),
      status(),
      turnStart(),
      tool(),
      reply("it finished"),
    ];
    expect(groupEntries(entries, false, true)).toEqual([
      { kind: "single", index: 0 },
      { kind: "work", indices: [1], replyIndex: 2 },
      { kind: "single", index: 2 },
      { kind: "activitygroup", indices: [3] },
      { kind: "single", index: 4 },
      { kind: "work", indices: [5], replyIndex: 6 },
      { kind: "single", index: 6 },
    ]);
    // the first turn's reply keeps its footer
    expect([...visibleFinalChunks(entries, false)].sort()).toEqual([2, 6]);
  });

  it("folds statuses after work with no reply into the work", () => {
    const entries = [user(), tool(), status(), turnStart(), reply("hi")];
    expect(groupEntries(entries, false, true)).toEqual([
      { kind: "single", index: 0 },
      { kind: "work", indices: [1, 2], replyIndex: null },
      { kind: "single", index: 3 },
      { kind: "single", index: 4 },
    ]);
  });

  it("closes the turn before while it runs", () => {
    const entries = [user(), tool(), reply("started"), turnStart(), status()];
    expect(groupEntries(entries, true, true)).toEqual([
      { kind: "single", index: 0 },
      { kind: "work", indices: [1], replyIndex: 2 },
      { kind: "single", index: 2 },
      { kind: "single", index: 3 },
      { kind: "activitygroup", indices: [4], live: 0 },
    ]);
    expect([...visibleFinalChunks(entries, true)]).toEqual([2]);
  });

  it("is a row of its own, with the status that set it off", () => {
    const entries = numbered([
      user(),
      tool(),
      reply("started"),
      status(),
      turnStart(),
      tool(),
      reply("done"),
    ]);
    const rows = toRows(entries, groupEntries(entries, false, true));
    expect(rows.map((row) => [row.kind, row.key])).toEqual([
      ["user", "0"],
      ["assistant", "1"],
      ["assistant", "3"],
    ]);
  });

  it("leaves no empty row for one that came to nothing", () => {
    const entries = numbered([
      user(),
      reply("hi"),
      turnStart(),
      turnStart(),
      reply("x"),
    ]);
    const keys = (e: PanelEntry[]) =>
      toRows(e, groupEntries(e, true, true)).map((row) => row.key);
    expect(keys(entries)).toEqual(["0", "1", "3"]);
    // The last may be about to say something.
    expect(keys(entries.slice(0, 3))).toEqual(["0", "1", "2"]);
  });
});

describe("a turn a background result starts", () => {
  const turnStart = (): PanelEntry => ({
    kind: "turn_start",
    id: id(),
    time: 0,
  });
  const exited = (name = "terminal_exited"): PanelEntry => ({
    kind: "tool",
    id: id(),
    name,
    args: { id: "t1", command: "pnpm build" },
    result: "Terminal `t1` (`pnpm build`): exited with code 0",
  });

  it("are a sub-agent's result or a terminal's exit, under any agent's name", () => {
    for (const name of [
      "terminal_exited",
      "mcp__ai-leash__terminal_exited",
      "sub_agent_result",
    ]) {
      expect(isBackgroundResult(exited(name))).toBe(true);
    }
    expect(isTerminalExit(exited())).toBe(true);
    expect(isTerminalExit(exited("sub_agent_result"))).toBe(false);
    expect(isBackgroundResult(tool("shell"))).toBe(false);
  });

  // you · [shell] started it · (it exits) [read] it built
  const entries = [
    user(),
    tool("shell"),
    reply("started"),
    turnStart(),
    exited(),
    tool(),
    reply("it built"),
  ];

  it("folds apart from the turn before, the exit on show between them", () => {
    expect(groupEntries(entries, false, true)).toEqual([
      { kind: "single", index: 0 },
      { kind: "work", indices: [1], replyIndex: 2 },
      { kind: "single", index: 2 },
      { kind: "single", index: 3 },
      { kind: "single", index: 4 },
      { kind: "work", indices: [5], replyIndex: 6 },
      { kind: "single", index: 6 },
    ]);
    // the reply before it keeps its footer
    expect([...visibleFinalChunks(entries, false)].sort()).toEqual([2, 6]);
  });

  it("keeps the reply before it on show while its turn runs", () => {
    const running = entries.slice(0, 6);
    expect(groupEntries(running, true, true)).toEqual([
      { kind: "single", index: 0 },
      { kind: "work", indices: [1], replyIndex: 2 },
      { kind: "single", index: 2 },
      { kind: "single", index: 3 },
      { kind: "single", index: 4 },
      { kind: "activitygroup", indices: [5], live: 0 },
    ]);
    expect([...visibleFinalChunks(running, true)]).toEqual([2]);
  });

  it("shows the exit as an incoming row, never grouped", () => {
    const items = groupEntries(entries, false, true);
    expect(toRows(entries, items).map((row) => row.kind)).toEqual([
      "user",
      "assistant",
      "incoming",
      "assistant",
    ]);
    expect(groupActivity([tool(), exited(), tool()])).toEqual([
      { kind: "activitygroup", indices: [0] },
      { kind: "single", index: 1 },
      { kind: "activitygroup", indices: [2] },
    ]);
  });
});

describe("compactions", () => {
  const compaction = (): PanelEntry => ({
    kind: "compaction",
    id: id(),
    summary: "Earlier: set up the repo.",
    time: 0,
  });

  it("stay on show mid-turn, splitting the work around them", () => {
    const entries = [user(), tool(), compaction(), tool(), reply()];
    const items = groupEntries(entries, false, true);
    expect(items).toEqual([
      { kind: "single", index: 0 },
      { kind: "work", indices: [1], replyIndex: null },
      { kind: "single", index: 2 },
      { kind: "work", indices: [3], replyIndex: 4 },
      { kind: "single", index: 4 },
    ]);
    expect(toRows(entries, items).map((r) => r.kind)).toEqual([
      "user",
      "assistant",
      "system",
      "assistant",
    ]);
  });

  it("split the turn still running too", () => {
    const entries = [user(), done(), compaction(), tool()];
    expect(groupEntries(entries, true, true)).toEqual([
      { kind: "single", index: 0 },
      {
        kind: "work",
        indices: [1],
        replyIndex: null,
        isRunning: true,
        start: 1,
      },
      { kind: "single", index: 2 },
      { kind: "activitygroup", indices: [3], live: 0 },
    ]);
  });
});

describe("turnFigurePlacement", () => {
  const report = { costs: [{ amount: 0.5, unit: "USD" }] };
  const turn = { report, seconds: 12 };
  const place = (entries: PanelEntry[], collapse = true) =>
    turnFigurePlacement(
      entries,
      visibleFinalChunks(entries, false),
      groupEntries(entries, false, collapse),
    );

  it("puts a turn's report in its last reply's footer, its time on its fold", () => {
    const entries = [
      user("first", turn),
      tool(),
      reply("first"),
      tool("edit"),
      reply("last"),
      user("next"),
      reply("unreported"),
    ];
    const { footers, works } = place(entries);
    expect([...footers]).toEqual([[4, { report }]]);
    expect([...works]).toEqual([[1, { seconds: 12 }]]);
    // With nothing folded, the footer has both.
    const open = place(entries, false);
    expect([...open.footers]).toEqual([[4, turn]]);
    expect(open.works.size).toBe(0);
  });

  it("falls back to the Worked row when the turn has no reply", () => {
    const entries: PanelEntry[] = [
      reply("before"),
      { kind: "turn_start", id: id(), time: 0, turn },
      thinking(),
      tool(),
      user("next"),
    ];
    const { footers, works } = place(entries);
    expect(footers.size).toBe(0);
    expect([...works]).toEqual([[2, turn]]);
  });
});

describe("a finished turn with no reply", () => {
  // The user refused the turn's only tool call and the agent stopped.
  const refused: PanelEntry[] = [user(), tool("edit")];

  it("folds into a Worked for row", () => {
    expect(groupEntries(refused, false, true)).toEqual([
      { kind: "single", index: 0 },
      { kind: "work", indices: [1], replyIndex: null },
    ]);
  });

  it("shows the call while it runs", () => {
    expect(groupEntries(refused, true, true)).toEqual([
      { kind: "single", index: 0 },
      { kind: "activitygroup", indices: [1], live: 0 },
    ]);
  });

  it("folds its trailing statuses with it", () => {
    const entries: PanelEntry[] = [
      user(),
      thinking(),
      tool(),
      { kind: "status", id: id(), content: "Cancelled" },
    ];
    expect(groupEntries(entries, false, true)).toEqual([
      { kind: "single", index: 0 },
      { kind: "work", indices: [1, 2, 3], replyIndex: null },
    ]);
  });

  it("puts its time and figures on its last Worked for row", () => {
    const turn = { report: { compactions: 1 }, seconds: 3 };
    const entries: PanelEntry[] = [
      user("hi", turn),
      tool(),
      { kind: "compaction", id: id(), time: 0 },
      tool("edit"),
    ];
    const items = groupEntries(entries, false, true);
    expect(items).toEqual([
      { kind: "single", index: 0 },
      { kind: "work", indices: [1], replyIndex: null },
      { kind: "single", index: 2 },
      { kind: "work", indices: [3], replyIndex: null },
    ]);
    const { footers, works } = turnFigurePlacement(
      entries,
      visibleFinalChunks(entries, false),
      items,
    );
    expect(footers.size).toBe(0);
    expect([...works]).toEqual([[3, turn]]);
  });
});
