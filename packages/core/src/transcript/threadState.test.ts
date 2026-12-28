import { describe, expect, it } from "vitest";
import type {
  ThreadEvent,
  ThreadInfo,
  ThreadItem,
  ThreadPage,
  ThreadSnapshot,
} from "../types/generated/host.ts";
import type { PanelEntry } from "./panelEntry.ts";
import {
  applyThreadEvents,
  askingOlderItems,
  EMPTY_THREAD_STATE,
  isTurnRunning,
  isWaitingForTurn,
  keptThread,
  openedThread,
  restoredThread,
  type ThreadState,
  turnMark,
  withOlderItems,
  withPending,
} from "./threadState.ts";

const id = (messageId: number, part = 0) => ({ messageId, part });
const user = (n: number, text = `u${n}`, clientId?: string): ThreadItem => ({
  type: "user",
  id: id(n),
  at: n,
  text,
  ...(clientId ? { clientId } : {}),
});
const reply = (n: number, text: string): ThreadItem => ({
  type: "reply",
  id: id(n),
  at: n,
  text,
});
const thinking = (n: number, text: string): ThreadItem => ({
  type: "thinking",
  id: id(n),
  at: n,
  text,
});
const tool = (n: number, part: number, more = {}): ThreadItem => ({
  type: "tool",
  id: id(n, part),
  at: n,
  call: { name: `t${part}`, arguments: {} },
  ...more,
});

const opened = (
  snapshot: Partial<ThreadSnapshot>,
  state = EMPTY_THREAD_STATE,
) => openedThread(state, { items: [], info: {}, ...snapshot });
const told = (state: ThreadState, ...events: ThreadEvent[]): ThreadState => {
  const next = applyThreadEvents(state, events);
  if (!next) throw new Error("there's a gap");
  return next;
};
const item = (item: ThreadItem): ThreadEvent => ({ type: "item", item });
const text = (n: number, at: number, more: string): ThreadEvent => ({
  type: "text",
  itemId: id(n),
  at,
  text: more,
});

const brief = (e: PanelEntry) =>
  e.kind === "text" || e.kind === "thinking" || e.kind === "status"
    ? e.content
    : e.kind === "tool"
      ? e.name
      : e.kind;
const shown = (state: ThreadState) => state.entries.map(brief);

describe("applyThreadEvents", () => {
  it("adds items in order, wherever they're from, and replaces them", () => {
    let state = opened({ items: [user(1), reply(5, "five")] });
    state = told(state, item(tool(3, 2)), item(tool(3, 1)), item(user(6)));
    expect(shown(state)).toEqual(["u1", "t1", "t2", "five", "u6"]);
    const kept = state.entries[0];
    state = told(state, item(tool(3, 1, { result: "ok" })));
    expect(state.entries[1]).toMatchObject({ name: "t1", result: "ok" });
    expect(state.entries).toHaveLength(5);
    // What didn't change is the same object, so its row needn't render.
    expect(state.entries[0]).toBe(kept);
  });

  it("puts text where it goes, once", () => {
    let state = opened({ items: [reply(1, "Hel")] });
    state = told(state, text(1, 3, "lo"), text(1, 5, " there"));
    expect(shown(state)).toEqual(["Hello there"]);
    // What the item had already when it was told, or some of it.
    state = told(state, text(1, 5, " there"), text(1, 6, "there."));
    expect(shown(state)).toEqual(["Hello there."]);
  });

  it("notices what it missed", () => {
    const state = opened({ items: [reply(2, "Hel")] });
    expect(applyThreadEvents(state, [text(2, 4, "o")])).toBeNull();
    expect(applyThreadEvents(state, [text(3, 1, "o")])).toBeNull();
    expect(applyThreadEvents(state, [text(1, 1, "o")])).toBeNull();
  });

  it("adds nothing to a text that's cut", () => {
    const cut: ThreadItem = { ...reply(1, "Hel"), isCut: true };
    const state = opened({ items: [cut] });
    expect(shown(told(state, text(1, 90, "o")))).toEqual(["Hel"]);
  });

  it("shows a call's output until it has a result", () => {
    const output = (output: string): ThreadEvent => ({
      type: "output",
      itemId: id(1, 1),
      output,
    });
    let state = opened({ items: [tool(1, 1)] });
    state = told(state, output("a"), output("ab"));
    expect(state.entries[0]).toMatchObject({ liveOutput: "ab" });
    state = told(state, item(tool(1, 1, { result: "abc" })), output("late"));
    expect(state.entries[0]).toMatchObject({ result: "abc" });
    expect(state.entries[0]).not.toHaveProperty("liveOutput");
  });

  it("leaves what's from before the loaded pages to its page", () => {
    const state = opened({ items: [user(5)], nextCursor: "5" });
    const next = told(
      state,
      item(tool(2, 1)),
      text(2, 8, "more"),
      { type: "output", itemId: id(2, 1), output: "x" },
      item({
        type: "plan",
        id: id(3),
        at: 3,
        planId: "p",
        plan: { kind: "text", text: "Do it" },
      }),
    );
    expect(shown(next)).toEqual(["u5"]);
    // The plan holds, wherever it is.
    expect(next.plans.proposal?.text).toBe("Do it");
  });

  it("has a thought go on until something follows it, or the turn ends", () => {
    const info = { runningSince: 1 };
    let state = opened({ items: [user(1), thinking(2, "Hm")], info });
    expect(state.entries[1]).toMatchObject({ kind: "thinking", done: false });
    expect(told(state, item(tool(3, 1))).entries[1]).toMatchObject({
      done: true,
    });
    state = told(state, { type: "info", info: {} });
    expect(state.entries[1]).toMatchObject({ done: true });
  });

  it("replaces the info, and minds no event it doesn't know", () => {
    const state = opened({
      info: { errors: [{ id: 1, message: "No" }], runningSince: 4 },
    });
    const newer = { type: "poll" } as unknown as ThreadEvent;
    const next = told(state, newer, {
      type: "info",
      info: { runningSince: 4 },
    });
    expect(next.info).toEqual({ runningSince: 4 });
    expect(next.entries).toBe(state.entries);
  });
});

describe("the turn's mark", () => {
  const lastTurn = { id: 1, outcome: "done" as const, endedAt: 9 };
  const failed = { id: 2, message: "Can't start" };

  it("is another once a turn started, ended or couldn't start", () => {
    const infos: ThreadInfo[] = [
      {},
      { runningSince: 9 },
      { lastTurn },
      // It started and ended within a second, and was told of once.
      { lastTurn: { ...lastTurn, id: 3 } },
      { lastTurn: { ...lastTurn, id: 3 }, errors: [failed] },
      { lastTurn: { ...lastTurn, id: 3 }, errors: [{ ...failed, id: 4 }] },
    ];
    const marks = infos.map((info) => turnMark({ info }));
    expect(new Set(marks).size).toBe(infos.length);
  });

  it("is the same when nothing came of what was sent yet", () => {
    const mark = turnMark({ info: { lastTurn, errors: [failed] } });
    const notice = { id: 5, message: "Failed to set model", isNotice: true };
    const usage = { promptTokens: 1, completionTokens: 1 };
    const info = { lastTurn, errors: [failed, notice], usage };
    expect(turnMark({ info })).toBe(mark);
  });
});

describe("a message that waits for its turn", () => {
  const sent = { clientId: "a", mark: turnMark(EMPTY_THREAD_STATE) };
  const saved = opened({ items: [user(1, "hi", "a")] });

  it("does until a turn starts, or can't be", () => {
    expect(isWaitingForTurn(saved, null)).toBe(false);
    expect(isWaitingForTurn(saved, sent)).toBe(true);
    for (const info of [
      { runningSince: 9 },
      { errors: [{ id: 2, message: "Can't start" }] },
    ]) {
      const state = told(saved, { type: "info", info });
      expect(isWaitingForTurn(state, sent)).toBe(false);
    }
  });

  it("doesn't once the thread is cleared, which looks like it did then", () => {
    const running = told(saved, { type: "info", info: { runningSince: 9 } });
    const cleared = openedThread(running, { items: [], info: {} });
    expect(turnMark(cleared)).toBe(sent.mark);
    expect(isWaitingForTurn(cleared, sent)).toBe(false);
  });
});

describe("a message just sent", () => {
  const sent = (state: ThreadState, clientId: string) =>
    withPending(state, {
      clientId,
      text: `sent ${clientId}`,
      attachments: [],
      time: 0,
    });

  it("is last until it's saved, and stays the same row then", () => {
    let state = sent(opened({ items: [user(1)] }), "a");
    state = told(state, item({ type: "status", id: id(2), at: 2, text: "s" }));
    expect(shown(state)).toEqual(["u1", "s", "sent a"]);
    const { id: row } = state.entries[2];
    state = told(state, item(user(3, "saved a", "a")), item(reply(4, "ok")));
    expect(shown(state)).toEqual(["u1", "s", "saved a", "ok"]);
    expect(state.entries[2].id).toBe(row);
    expect(state.pending).toBeNull();
  });

  it("goes with a thread told in full only once it's there", () => {
    const state = sent(EMPTY_THREAD_STATE, "b");
    const before = opened({ items: [user(1, "saved a", "a")] }, state);
    expect(shown(before)).toEqual(["saved a", "sent b"]);
    const saved = [user(1, "saved a", "a"), user(2, "saved b", "b")];
    expect(shown(opened({ items: saved }, before))).toEqual([
      "saved a",
      "saved b",
    ]);
  });

  it("that couldn't be sent stays until the next", () => {
    const state = sent(sent(EMPTY_THREAD_STATE, "a"), "b");
    expect(shown(state)).toEqual(["sent b"]);
  });
});

describe("pages", () => {
  const latest = { items: [user(5), reply(6, "six")], nextCursor: "5" };
  const page = { items: [user(3), reply(4, "four")], nextCursor: "3" };
  const paged = (state: ThreadState, page: ThreadPage): ThreadState => {
    const next = withOlderItems(state, page);
    if (!next) throw new Error("there's a gap");
    return next;
  };
  const older = (state: ThreadState, page: ThreadPage) =>
    paged(askingOlderItems(state), page);

  it("go before what's there, and only where they belong", () => {
    const state = older(opened(latest), page);
    expect(shown(state)).toEqual(["u3", "four", "u5", "six"]);
    expect(state.nextCursor).toBe("3");
    // It's there already.
    expect(withOlderItems(state, page)).toBe(state);
    const all = older(state, { items: [user(1)] });
    expect(all.nextCursor).toBeNull();
    expect(all.entries).toHaveLength(5);
  });

  it("don't undo what was told while they were on their way", () => {
    const output = (n: number, output: string): ThreadEvent => ({
      type: "output",
      itemId: id(n, 1),
      output,
    });
    const plan = (n: number, text: string): ThreadItem => ({
      type: "plan",
      id: id(n),
      at: n,
      planId: "p",
      plan: { kind: "text", text },
    });
    const asking = askingOlderItems(opened(latest));
    const state = told(
      asking,
      item(tool(2, 1, { result: "done" })),
      output(3, "new"),
      text(4, 4, "teen"),
      text(4, 8, "th"),
      item(plan(1, "Old")),
      item(plan(7, "New")),
    );
    // Read before all of that.
    const next = paged(state, {
      items: [plan(1, "Older"), tool(2, 1), tool(3, 1), reply(4, "four")],
    });
    expect(next.items.map((i) => i.id.messageId)).toEqual([
      1, 2, 3, 4, 5, 6, 7,
    ]);
    expect(next.items[0]).toMatchObject({ plan: { text: "Old" } });
    expect(next.items[1]).toMatchObject({ result: "done" });
    expect(next.items[2]).toMatchObject({ output: "new" });
    expect(next.items[3]).toMatchObject({ text: "fourteenth" });
    expect(next.plans.proposal?.text).toBe("New");
    // What came before it was asked for is on it.
    const before = told(opened(latest), item(reply(4, "f")));
    expect(shown(older(before, page))).toContain("four");
  });

  it("are asked for again when the thread was told in full meanwhile", () => {
    const asking = askingOlderItems(opened(latest));
    // Without the last message of the page.
    const state = opened(latest, asking);
    expect(withOlderItems(state, page)).toBe(state);
    expect(state.nextCursor).toBe("5");
  });

  it("stay when the thread is told in full again", () => {
    const state = older(opened(latest), page);
    const next = opened({ items: [user(6), user(7)], nextCursor: "6" }, state);
    expect(shown(next)).toEqual(["u3", "four", "u5", "u6", "u7"]);
    expect(next.nextCursor).toBe("3");
  });

  it("go when there's a gap after them, or the thread was cleared", () => {
    const state = older(opened(latest), page);
    const far = opened({ items: [user(90)], nextCursor: "90" }, state);
    expect(shown(far)).toEqual(["u90"]);
    expect(far.nextCursor).toBe("90");
    expect(shown(opened({}, state))).toEqual([]);
    expect(shown(opened({ items: [user(6)] }, state))).toEqual(["u6"]);
  });
});

describe("a kept thread", () => {
  it("is shown again as it was, with no turn still running", () => {
    const state = opened({
      items: [user(1), thinking(2, "Hm")],
      nextCursor: "1",
      info: { runningSince: 7 },
    });
    const kept = JSON.parse(JSON.stringify(keptThread(state)));
    const restored = restoredThread(EMPTY_THREAD_STATE, kept);
    expect(restored.items).toEqual(state.items);
    expect(restored.nextCursor).toBe("1");
    expect(isTurnRunning(restored)).toBe(false);
    expect(shown(restored)).toEqual(shown(state));
  });
});
