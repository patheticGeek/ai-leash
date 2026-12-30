import { describe, expect, it } from "vitest";
import { isTurnRunning } from "../transcript/threadState.ts";
import {
  createScenarioPlayer,
  type DemoClock,
  type PlayerState,
  sceneStateAt,
} from "./player.ts";
import type {
  DemoScenario,
  DemoScene,
  DemoStep,
  UserAction,
} from "./scenario.ts";

// A clock that moves only when told to, running what's due in time order.
function fakeClock() {
  let now = 0;
  let seq = 0;
  let timers: { at: number; seq: number; fn: () => void }[] = [];
  const clock: DemoClock = {
    now: () => now,
    schedule(fn, ms) {
      const timer = { at: now + ms, seq: seq++, fn };
      timers.push(timer);
      return () => {
        timers = timers.filter((t) => t !== timer);
      };
    },
  };
  function advance(ms: number) {
    const end = now + ms;
    for (;;) {
      const due = timers
        .filter((t) => t.at <= end)
        .sort((a, b) => a.at - b.at || a.seq - b.seq)[0];
      if (!due) break;
      timers = timers.filter((t) => t !== due);
      now = due.at;
      due.fn();
    }
    now = end;
  }
  return { clock, advance, pending: () => timers.length };
}

const chunk = (at: number, text: string): DemoStep => ({
  at,
  kind: "event",
  event: { type: "chunk", payload: text },
});

function scene(id: string, steps: DemoStep[], extra: Partial<DemoScene> = {}) {
  return {
    id,
    title: id,
    thread: { id: `${id}-thread`, title: `Thread ${id}` },
    steps,
    ...extra,
  };
}

const SCENARIO: DemoScenario = {
  version: 2,
  title: "Demo",
  scenes: [
    scene("one", [
      { at: 0, kind: "user", action: { type: "type", text: "Hi!", cps: 10 } },
      { at: 400, kind: "user", action: { type: "send" } },
      chunk(500, "Hello"),
      chunk(600, ", there"),
      { at: 700, kind: "event", event: { type: "done", payload: null } },
    ]),
    scene("two", [chunk(0, "Second"), chunk(1000, " scene")]),
  ],
};

function start(scenario = SCENARIO, loop = false) {
  const { clock, advance, pending } = fakeClock();
  const states: PlayerState[] = [];
  const player = createScenarioPlayer({
    scenario,
    clock,
    onState: (s) => states.push(s),
    loop,
    epoch: 1_000_000,
  });
  const last = () => states[states.length - 1];
  const thread = (id = "one-thread") => last().scene.threads[id];
  const text = (id?: string) =>
    thread(id).state.entries.map((e) =>
      e.kind === "text" ? `${e.role}:${e.content}` : e.kind,
    );
  return { player, advance, pending, states, last, thread, text };
}

describe("createScenarioPlayer", () => {
  it("starts paused at the first scene's start", () => {
    const { last, pending } = start();
    expect(last()).toMatchObject({
      sceneId: "one",
      position: 0,
      duration: 700,
      playing: false,
      ended: false,
    });
    expect(pending()).toBe(0);
  });

  it("types into the composer a character at a time, then sends it", () => {
    const { player, advance, thread, text } = start();
    player.play();
    expect(thread().composer).toBe("");
    advance(100);
    expect(thread().composer).toBe("H");
    advance(100);
    expect(thread().composer).toBe("Hi");
    advance(150);
    expect(thread().composer).toBe("Hi!");
    advance(50);
    expect(thread().composer).toBe("");
    expect(isTurnRunning(thread().state)).toBe(true);
    expect(text()).toEqual(["user:Hi!"]);
  });

  it("applies events in order, through the transcript reducer", () => {
    const { player, advance, states, text } = start();
    player.play();
    advance(550);
    expect(text()).toEqual(["user:Hi!", "assistant:Hello"]);
    advance(100);
    expect(text()).toEqual(["user:Hi!", "assistant:Hello, there"]);
    advance(50);
    // The scene's end is shown before the next scene starts.
    const end = states.findLast((s) => s.sceneId === "one");
    const thread = end?.scene.threads["one-thread"];
    expect(end?.position).toBe(700);
    expect(thread && isTurnRunning(thread.state)).toBe(false);
    // The entries' times count from the epoch.
    expect(thread?.state.entries[1]).toMatchObject({ time: 1_000_500 });
    expect(thread?.state.info.lastTurn).toEqual({
      id: 1_000_700,
      outcome: "done",
      endedAt: 1_000.7,
    });
  });

  it("moves on to the next scene, and ends after the last", () => {
    const { player, advance, last, text } = start();
    player.play();
    advance(700);
    expect(last()).toMatchObject({ sceneId: "two", position: 0 });
    expect(text("two-thread")).toEqual(["assistant:Second"]);
    advance(1000);
    expect(last()).toMatchObject({
      sceneId: "two",
      position: 1000,
      playing: false,
      ended: true,
    });
    expect(text("two-thread")).toEqual(["assistant:Second scene"]);
  });

  it("loops back to the first scene", () => {
    const { player, advance, last } = start(SCENARIO, true);
    player.play();
    advance(1700);
    expect(last()).toMatchObject({
      sceneId: "one",
      position: 0,
      playing: true,
    });
    advance(700);
    expect(last().sceneId).toBe("two");
  });

  it("plays faster or slower", () => {
    const { player, advance, last, text } = start();
    player.setSpeed(2);
    player.play();
    advance(250);
    expect(text()).toEqual(["user:Hi!", "assistant:Hello"]);
    expect(last().position).toBe(500);
    // Slower: the next 100 ms of the scene take 200.
    player.setSpeed(0.5);
    advance(199);
    expect(text()).toEqual(["user:Hi!", "assistant:Hello"]);
    advance(1);
    expect(text()).toEqual(["user:Hi!", "assistant:Hello, there"]);
    expect(() => player.setSpeed(0)).toThrow(RangeError);
  });

  it("pauses and resumes where it was", () => {
    const { player, advance, last, text, pending } = start();
    player.play();
    advance(520);
    player.pause();
    expect(last()).toMatchObject({ playing: false, position: 520 });
    expect(pending()).toBe(0);
    advance(10_000);
    expect(text()).toEqual(["user:Hi!", "assistant:Hello"]);
    player.play();
    advance(79);
    expect(text()).toEqual(["user:Hi!", "assistant:Hello"]);
    advance(1);
    expect(text()).toEqual(["user:Hi!", "assistant:Hello, there"]);
  });

  it("seeks deterministically: the same state as playing there", () => {
    const played = start();
    played.player.play();
    played.advance(650);
    played.player.pause();

    const sought = start();
    sought.player.seek(400);
    sought.player.seek(650);
    expect(sought.last().scene).toEqual(played.last().scene);
    expect(sought.last().scene).toEqual(
      sceneStateAt(SCENARIO.scenes[0], 650, 1_000_000),
    );
    // Backwards too: rebuilt from the scene's start.
    sought.player.seek(150);
    expect(sought.thread().composer).toBe("H");
    expect(sought.text()).toEqual([]);
  });

  it("seeks to a scene, and keeps playing if it was", () => {
    const { player, advance, last, text } = start();
    player.play();
    player.seekToScene("two");
    expect(last()).toMatchObject({ sceneId: "two", playing: true });
    advance(1000);
    expect(text("two-thread")).toEqual(["assistant:Second scene"]);
    expect(() => player.seekToScene("nope")).toThrow(RangeError);
  });

  it("replays from the start when played after the end", () => {
    const { player, advance, last } = start();
    player.play();
    advance(5000);
    expect(last().ended).toBe(true);
    player.play();
    expect(last()).toMatchObject({ sceneId: "one", position: 0, ended: false });
  });

  it("stops for good once disposed", () => {
    const { player, advance, states, pending } = start();
    player.play();
    player.dispose();
    const count = states.length;
    advance(5000);
    player.seek(100);
    expect(states).toHaveLength(count);
    expect(pending()).toBe(0);
  });

  it("holds a scene's end for its duration", () => {
    const { player, advance, last } = start({
      ...SCENARIO,
      scenes: [scene("held", [chunk(0, "x")], { duration: 3000 })],
    });
    player.play();
    advance(2999);
    expect(last().playing).toBe(true);
    advance(1);
    expect(last().ended).toBe(true);
  });

  it("doesn't spin on a looped scenario with no length", () => {
    const { player, last } = start(
      { ...SCENARIO, scenes: [scene("empty", [chunk(0, "x")])] },
      true,
    );
    player.play();
    expect(last().ended).toBe(true);
  });
});

describe("a scene's turns", () => {
  it("keep their time once over, on what opened them", () => {
    const user = (at: number, content: string): DemoStep => ({
      at,
      kind: "event",
      event: { type: "user_message", payload: content },
    });
    const done = (at: number): DemoStep => ({
      at,
      kind: "event",
      event: { type: "done", payload: null },
    });
    // The first turn is from before the scene.
    const timed = scene("timed", [
      user(-42_000, "Go"),
      chunk(-41_000, "Done"),
      done(-2_000),
      user(1_000, "Again"),
      done(4_000),
    ]);
    const seconds = (t: number) =>
      sceneStateAt(timed, t, 100_000).threads["timed-thread"].state.entries.map(
        (e) => e.kind === "text" && e.turn?.seconds,
      );
    expect(seconds(0)).toEqual([40, undefined]);
    expect(seconds(1_000)).toEqual([40, undefined, undefined]);
    expect(seconds(4_000)).toEqual([40, undefined, 3]);
  });
});

describe("a scene's user actions", () => {
  const card = (id: string, status: "todo" | "in_progress" | "done") => ({
    id,
    number: Number(id.slice(1)),
    title: id,
    status,
  });
  const base = scene(
    "s",
    [
      {
        at: 0,
        kind: "event",
        event: {
          type: "permission_request",
          payload: {
            id: "p",
            threadId: "s-thread",
            ownerThreadId: null,
            kind: "shell",
            title: "Run",
            detail: "ls",
          },
        },
      },
      {
        at: 10,
        kind: "user",
        action: { type: "answer_permission", approved: true },
      },
      {
        at: 20,
        kind: "user",
        action: { type: "move_card", card: "t1", to: "done" },
      },
      {
        at: 30,
        kind: "user",
        action: { type: "move_card", card: "t3", to: "todo", index: 0 },
      },
      {
        at: 40,
        kind: "user",
        action: { type: "open_side_thread", thread: "side" },
      },
      {
        at: 40,
        kind: "user",
        thread: "side",
        action: { type: "type", text: "ok", cps: 200 },
      },
      { at: 45, kind: "user", action: { type: "select_text", text: "Found" } },
      { at: 46, kind: "user", action: { type: "select_text", text: null } },
      { at: 50, kind: "user", action: { type: "open_palette", query: "Run" } },
      { at: 60, kind: "user", action: { type: "close_palette" } },
      {
        at: 70,
        kind: "event",
        event: {
          type: "tool_call",
          payload: { callId: "c", name: "spawn_sub_agent", arguments: {} },
        },
      },
      {
        at: 80,
        kind: "event",
        event: {
          type: "sub_agent_start",
          payload: {
            callId: "c",
            threadId: "sub",
            description: "Look",
            prompt: "Find it",
            model: "m",
          },
        },
      },
      {
        at: 90,
        kind: "event",
        thread: "sub",
        event: { type: "chunk", payload: "Found" },
      },
      { at: 95, kind: "event", event: { type: "title", payload: "Renamed" } },
    ],
    {
      sideThreads: [{ id: "side", title: "Side" }],
      board: [
        card("t1", "todo"),
        card("t2", "todo"),
        card("t3", "in_progress"),
      ],
    },
  );

  it("answer prompts, move cards, open threads and the palette", () => {
    expect(sceneStateAt(base, 0).permission?.id).toBe("p");
    expect(sceneStateAt(base, 10).permission).toBeNull();
    expect(
      sceneStateAt(base, 30).board.map((c) => `${c.id}:${c.status}`),
    ).toEqual(["t3:todo", "t2:todo", "t1:done"]);
    expect(sceneStateAt(base, 45).selection).toEqual({
      thread: "s-thread",
      text: "Found",
    });
    expect(sceneStateAt(base, 46).selection).toBeNull();
    const at50 = sceneStateAt(base, 50);
    expect(at50.sideThread).toBe("side");
    expect(at50.threads.side.composer).toBe("ok");
    expect(at50.palette).toEqual({ query: "Run" });
    expect(sceneStateAt(base, 60).palette).toBeNull();
  });

  it("follow a sub-agent's thread and the agent's own title", () => {
    const at95 = sceneStateAt(base, 95);
    expect(
      at95.subAgents.sub.entries.map((e) => e.kind === "text" && e.content),
    ).toEqual(["Find it", "Found"]);
    expect(at95.threads["s-thread"].state.entries).toMatchObject([
      { subAgents: [{ threadId: "sub", description: "Look" }] },
    ]);
    expect(at95.threads["s-thread"].meta.title).toBe("Renamed");
  });
});

describe("mentioning a terminal and a Browser tab", () => {
  const sent = scene(
    "t",
    [
      {
        at: 0,
        kind: "user",
        action: {
          type: "type",
          text: "See @terminal:7c2e9a14 and @browser:b4d81f06, not @terminal:deadbeef",
          cps: 10_000,
        },
      },
      { at: 100, kind: "user", action: { type: "send" } },
      { at: 200, kind: "event", event: { type: "done", payload: null } },
    ],
    {
      tabs: [
        { id: "terminal:7c2e9a14-1", kind: "terminal", title: "Dev server" },
        { id: "browser:b4d81f06-1", kind: "browser", title: "Welcome" },
      ],
    },
  );

  it("sends the scene's ones with the message, by what they're called", () => {
    const [message] = sceneStateAt(sent, 200).threads["t-thread"].state.entries;
    expect(message).toMatchObject({
      terminals: [{ handle: "7c2e9a14", title: "Dev server" }],
      browsers: [{ handle: "b4d81f06", title: "Welcome" }],
    });
  });
});

describe("mentioning a thread", () => {
  const OTHER = "3f9c2a71-0000-4000-8000-000000000000";
  const mentions = scene(
    "m",
    [
      { at: 0, kind: "user", action: { type: "type", text: "See ", cps: 100 } },
      {
        at: 100,
        kind: "user",
        action: { type: "mention_thread", mention: OTHER, ms: 100 },
      },
      { at: 300, kind: "user", action: { type: "type", text: "ok", cps: 100 } },
      { at: 400, kind: "user", action: { type: "send" } },
      { at: 500, kind: "event", event: { type: "done", payload: null } },
      { at: 600, kind: "user", action: { type: "open_thread", thread: OTHER } },
      {
        at: 700,
        kind: "user",
        action: { type: "pick_choice", message: "Go with A" },
      },
    ],
    { sideThreads: [{ id: OTHER, title: "Other" }] },
  );
  const at = (ms: number) => sceneStateAt(mentions, ms);

  it("drags it over the composer, then writes its token there", () => {
    expect(at(100).drag).toMatchObject({
      mention: OTHER,
      thread: "m-thread",
      isOver: false,
    });
    expect(at(160).drag?.isOver).toBe(true);
    expect(at(160).threads["m-thread"].composer).toBe("See ");
    expect(at(200).drag).toBeNull();
    expect(at(200).threads["m-thread"].composer).toBe("See @thread:3f9c2a71 ");
    expect(at(330).threads["m-thread"].composer).toBe(
      "See @thread:3f9c2a71 ok",
    );
  });

  it("shows each change of the drag as it plays", () => {
    const { player, advance, last } = start({
      version: 2,
      title: "Mention",
      scenes: [mentions],
    });
    player.play();
    advance(160);
    expect(last().scene.drag?.isOver).toBe(true);
    advance(40);
    expect(last().scene.drag).toBeNull();
    expect(last().position).toBe(200);
  });

  it("sends the thread with the message, and opens it", () => {
    expect(at(400).threads["m-thread"].state.entries[0]).toMatchObject({
      content: "See @thread:3f9c2a71 ok",
      threads: [OTHER],
    });
    expect(at(500).openThread).toBeNull();
    expect(at(600).openThread).toBe(OTHER);
  });

  it("sends a picked choice as the user's message", () => {
    const picked = at(700);
    expect(picked.picked).toEqual({ thread: "m-thread", message: "Go with A" });
    expect(isTurnRunning(picked.threads["m-thread"].state)).toBe(true);
    expect(picked.threads["m-thread"].state.entries.at(-1)).toMatchObject({
      role: "user",
      content: "Go with A",
    });
  });
});

it("moves a thread to another agent", () => {
  const user = (at: number, action: UserAction): DemoStep => ({
    at,
    kind: "user",
    action,
  });
  const switching = scene("s", [
    user(0, { type: "open_model_picker" }),
    user(10, { type: "open_model_picker", query: "ant" }),
    user(20, { type: "pick_model", agent: "Antigravity", model: "Auto" }),
    user(30, { type: "open_handoff", open: true }),
    user(40, { type: "open_handoff", open: false }),
  ]);
  const at = (t: number) => sceneStateAt(switching, t);
  const threadAt = (t: number) => at(t).threads["s-thread"];

  expect(at(0).modelPicker).toEqual({ thread: "s-thread", query: "" });
  expect(at(10).modelPicker?.query).toBe("ant");
  expect(threadAt(10).meta.agent).not.toBe("Antigravity");
  expect(at(20).modelPicker).toBeNull();
  expect(threadAt(20).meta).toMatchObject({
    agent: "Antigravity",
    model: "Auto",
  });
  expect(threadAt(30).isHandoffOpen).toBe(true);
  expect(threadAt(40).isHandoffOpen).toBe(false);
});

describe("reviewing a thread's work", () => {
  const user = (at: number, action: UserAction): DemoStep => ({
    at,
    kind: "user",
    action,
  });
  const base = scene("r", [
    user(0, { type: "open_work", open: true }),
    user(10, { type: "open_work", open: false }),
    user(20, { type: "open_diff", path: "src/a.ts" }),
    user(100, {
      type: "write_comment",
      path: "src/a.ts",
      startLine: 3,
      text: "Why?",
      cps: 10,
    }),
    user(600, { type: "save_comment" }),
    user(700, { type: "type", text: "Nearly there.", cps: 1000 }),
    user(800, { type: "send_review" }),
  ]);
  const at = (t: number) => sceneStateAt(base, t).threads["r-thread"];

  it("opens and folds the last turn's work, and opens a changed file", () => {
    expect(at(0).isWorkOpen).toBe(true);
    expect(at(10).isWorkOpen).toBe(false);
    expect(at(10).diffPath).toBeNull();
    expect(at(20).diffPath).toBe("src/a.ts");
  });

  it("types a comment, keeps it as a draft, then sends the review", () => {
    const comment = { path: "src/a.ts", startLine: 3, endLine: 3 };
    expect(at(100).comment).toEqual({ ...comment, body: "" });
    expect(at(300).comment).toEqual({ ...comment, body: "Wh" });
    expect(at(300).composer).toBe("");
    expect(at(600).comment).toBeNull();
    expect(at(600).comments).toEqual([{ ...comment, body: "Why?" }]);
    const sent = at(800);
    expect(sent.comments).toEqual([]);
    expect(sent.composer).toBe("");
    expect(isTurnRunning(sent.state)).toBe(true);
    expect(sent.state.entries).toMatchObject([
      {
        role: "user",
        mentions: ["src/a.ts"],
        content: `Code review: 1 comment. Please address each one. The files are attached; line numbers are the file's current lines.

### 1. @src/a.ts:3
Why?

### Overall
Nearly there.`,
      },
    ]);
  });

  it("sends several comments together, one of them on a range", () => {
    const two = scene("two", [
      user(0, {
        type: "write_comment",
        path: "src/a.ts",
        startLine: 3,
        text: "Why?",
      }),
      user(500, { type: "save_comment" }),
      user(600, {
        type: "write_comment",
        path: "src/a.ts",
        startLine: 5,
        endLine: 8,
        text: "Simplify.",
      }),
      user(1500, { type: "save_comment" }),
      user(1600, { type: "send_review" }),
    ]);
    const thread = (t: number) => sceneStateAt(two, t).threads["two-thread"];
    expect(thread(600).comment).toMatchObject({ startLine: 5, endLine: 8 });
    expect(thread(1500).comments).toMatchObject([
      { startLine: 3, endLine: 3 },
      { startLine: 5, endLine: 8, body: "Simplify." },
    ]);
    const [message] = thread(1600).state.entries;
    expect(message).toMatchObject({ role: "user" });
    const content = "content" in message ? message.content : "";
    expect(content).toContain("Code review: 2 comments.");
    expect(content).toContain("### 1. @src/a.ts:3\nWhy?");
    expect(content).toContain("### 2. @src/a.ts:5-8\nSimplify.");
  });
});

it("starts a board task: its card moves and gets its thread", () => {
  const base = scene(
    "b",
    [
      {
        at: 5,
        kind: "user",
        action: { type: "start_task", card: "t1", thread: "task" },
      },
    ],
    {
      sideThreads: [{ id: "task", title: "Task" }],
      board: [
        { id: "t1", number: 1, title: "One", status: "todo" },
        { id: "t2", number: 2, title: "Two", status: "in_progress" },
      ],
    },
  );
  expect(sceneStateAt(base, 0).board[0].thread).toBeUndefined();
  expect(sceneStateAt(base, 5).board).toMatchObject([
    { id: "t2" },
    { id: "t1", status: "in_progress", thread: "task" },
  ]);
});

it("a phone is picked up and swiped on, whatever a thread asks", () => {
  const user = (at: number, action: UserAction): DemoStep => ({
    at,
    kind: "user",
    action,
  });
  const scrolling = scene("p", [
    user(0, { type: "scroll_phone" }),
    user(10, { type: "open_phone" }),
    user(20, { type: "scroll_phone" }),
    user(30, { type: "answer_permission", approved: true }),
    user(40, { type: "scroll_phone" }),
  ]);
  const phoneAt = (t: number) => sceneStateAt(scrolling, t).phone;
  expect(phoneAt(0)).toBeNull();
  expect(phoneAt(10)).toEqual({ swipes: 0 });
  expect(phoneAt(30)).toEqual({ swipes: 1 });
  expect(phoneAt(40)).toEqual({ swipes: 2 });
});
