import { describe, expect, it } from "vitest";
import clientMessages from "../../../../crates/protocol/fixtures/client.json" with {
  type: "json",
};
import hostMessages from "../../../../crates/protocol/fixtures/host.json" with {
  type: "json",
};
import newerMessages from "../../../../crates/protocol/fixtures/newer/host.json" with {
  type: "json",
};
import olderMessages from "../../../../crates/protocol/fixtures/older/host.json" with {
  type: "json",
};
import { messagesToEntries } from "../transcript/index.ts";
import {
  applyHostMessage,
  EMPTY_REMOTE_STATE,
  featureOf,
  type HostMessage,
  parseHostAddress,
  promptThreadId,
  type RemoteMethod,
  type RemotePrompt,
  type RemoteThread,
  readResult,
  readRpcError,
  readThreadEvent,
  readTopicEvent,
  readTranscript,
  type TranscriptItem,
  waitingCount,
} from "./index.ts";

const thread: RemoteThread = {
  id: "a",
  title: "Fix the build",
  projectId: "p",
  projectName: "studio",
  taskNumber: 3,
  state: "running",
  runningSince: 100,
  lastReplyAt: null,
  updatedAt: 100,
};

const permission: RemotePrompt = {
  kind: "permission",
  request: {
    id: "p1",
    threadId: "sub",
    ownerThreadId: "a",
    kind: "shell",
    title: "Run shell command",
    detail: "pnpm build",
  },
};

const play = (...messages: HostMessage[]) =>
  messages.reduce(applyHostMessage, EMPTY_REMOTE_STATE);

describe("applyHostMessage", () => {
  const snapshot: HostMessage = {
    type: "snapshot",
    projects: [{ id: "p", name: "studio", lastOpenedAt: 90 }],
    threads: [thread],
    prompts: [],
  };

  it("adds, changes and removes threads", () => {
    const idle: RemoteThread = { ...thread, state: "idle", runningSince: null };
    expect(play(snapshot, { type: "thread", thread: idle }).threads).toEqual([
      idle,
    ]);
    const other = { ...thread, id: "b" };
    expect(play(snapshot, { type: "thread", thread: other }).threads).toEqual([
      thread,
      other,
    ]);
    expect(
      play(snapshot, { type: "thread_removed", threadId: "a" }).threads,
    ).toEqual([]);
  });

  it("takes the projects as they come", () => {
    const projects = [{ id: "q", name: "blog", lastOpenedAt: 95 }];
    expect(play(snapshot).projects[0]?.name).toBe("studio");
    expect(play(snapshot, { type: "projects", projects }).projects).toEqual(
      projects,
    );
  });

  it("holds a prompt once, until it's resolved", () => {
    const ask: HostMessage = { type: "prompt", prompt: permission };
    expect(play(snapshot, ask, ask).prompts).toEqual([permission]);
    expect(
      play(snapshot, ask, { type: "prompt_resolved", requestId: "p1" }).prompts,
    ).toEqual([]);
  });

  it("drops what a reconnect's snapshot no longer has", () => {
    const ask: HostMessage = { type: "prompt", prompt: permission };
    expect(play(snapshot, ask, snapshot).prompts).toEqual([]);
  });
});

it("shows a sub-agent's prompt under its owner", () => {
  expect(promptThreadId(permission)).toBe("a");
});

it("counts the threads that wait, not their prompts", () => {
  const other = { ...permission.request, id: "p2" };
  const state = {
    threads: [thread, { ...thread, id: "b", waitingFor: "question" as const }],
    prompts: [permission, { kind: "permission" as const, request: other }],
  };
  expect(waitingCount(state)).toBe(2);
  expect(waitingCount(EMPTY_REMOTE_STATE)).toBe(0);
});

// What desktops of any version say (`crates/protocol/fixtures/`).
describe("other versions", () => {
  // The JSON modules' strings are only `string`.
  const played = (messages: unknown) => play(...(messages as HostMessage[]));

  it("reads everything today's desktop says", () => {
    const { projects, threads, prompts, access } = played(hostMessages);
    // Changed since the welcome, and kept through the snapshot.
    expect(access).toEqual({ level: "read_write" });
    // Named by the nav panel, whatever its folder is called.
    expect(projects.map((p) => p.name)).toEqual(["studio", "My blog"]);
    expect(threads.map((t) => [t.id, t.state])).toEqual([
      ["t1", "running"],
      ["t2", "finished"],
      ["t3", "failed"],
    ]);
    // They were whole already: nothing is made up.
    const snapshot = hostMessages.find((m) => m.type === "snapshot");
    expect(threads.slice(0, 2)).toEqual(snapshot?.threads);
    expect(prompts.map((p) => [p.kind, p.request.id])).toEqual([
      ["question", "r2"],
    ]);
    // A sub-agent asked: its own thread isn't listed.
    expect(prompts.map(promptThreadId)).toEqual(["t2"]);
  });

  it("fills in what an older one leaves out", () => {
    const { projects, threads, prompts, access } = played(olderMessages);
    expect(access).toEqual({ level: "read" });
    expect(projects).toEqual([]);
    expect(threads).toMatchObject([
      { id: "t1", projectId: "studio", updatedAt: 1_700_000_000 },
      { id: "t2", projectId: null, state: "failed", updatedAt: 0 },
    ]);
    expect(prompts.map(promptThreadId)).toEqual(["t1"]);
  });

  it("never shows a path for a project's name", () => {
    const named = (name: string) =>
      played([
        { type: "projects", projects: [{ id: "p", name, lastOpenedAt: 0 }] },
      ]).projects[0]?.name;
    expect(named("/home/sam/code/blog")).toBe("blog");
    expect(named("C:\\code\\blog\\")).toBe("blog");
    expect(named("/")).toBe("/");
    expect(named("blog/next")).toBe("blog/next");
  });

  it("makes do with what it doesn't know of a newer one's", () => {
    const { projects, threads, prompts, access } = played(newerMessages);
    // A level it doesn't know is the least.
    expect(access).toEqual({ level: "read" });
    expect(played(newerMessages.slice(0, 1)).access).toMatchObject({
      level: "read_write",
    });
    expect(projects.map((p) => p.name)).toEqual(["studio"]);
    expect(threads.map((t) => [t.id, t.state, t.waitingFor])).toEqual([
      ["t1", "idle", undefined],
      ["t2", "idle", "unknown"],
    ]);
    // Still something that waits, under its owner.
    expect(prompts.map((p) => p.kind)).toEqual(["unknown"]);
    expect(prompts.map(promptThreadId)).toEqual(["t1"]);
    expect(waitingCount({ threads, prompts })).toBe(2);
  });

  it("goes back to the least with a desktop that no longer says", () => {
    const access = { level: "read_write" };
    const [, welcome] = hostMessages;
    expect(
      played([
        { type: "access", access },
        { ...welcome, access: undefined },
      ]).access,
    ).toEqual({ level: "read" });
  });

  it("drops a prompt that doesn't say what it's about", () => {
    const prompt = { kind: "signature", document: "x" };
    expect(played([{ type: "prompt", prompt }]).prompts).toEqual([]);
  });
});

describe("what the phone asks for and follows", () => {
  // The fixtures' requests, by their ids.
  const METHODS = Object.fromEntries(
    clientMessages.flatMap((m) => (m.id ? [[m.id, m.method]] : [])),
  ) as Record<string, RemoteMethod>;
  const read = (messages: unknown) => {
    const read = { results: [], errors: [], events: [] } as {
      results: unknown[];
      errors: unknown[];
      events: unknown[];
    };
    for (const m of messages as HostMessage[]) {
      if (m.type === "response" && m.error) read.errors.push(m.error);
      else if (m.type === "response") {
        read.results.push(readResult(METHODS[m.id], m.result));
      } else if (m.type === "event") {
        read.events.push(readTopicEvent(m.topic as "thread:t1", m.payload));
      }
    }
    return read;
  };

  it("reads today's desktop's answers and events", () => {
    const { results, errors, events } = read(hostMessages);
    const thread = { id: "t3", state: "failed" };
    expect(results).toMatchObject([
      { thread },
      { before: 1 },
      { items: [] },
      { usage: { promptTokens: 42_000 }, rateLimit: { resumes: true } },
      { subAgents: [{ state: "running" }, {}, {}], sideThreads: [{}, {}] },
    ]);
    expect(errors.map((e) => readRpcError(e as never).code)).toEqual([
      "unknown_method",
    ]);
    expect(events[0]).toMatchObject({ type: "thread", thread });
    // Every other one is something the transcript takes, but for the one that
    // says to read it again.
    const unread = events.filter((e) => !readThreadEvent(e as never));
    expect(unread).toEqual([events[0], { type: "history_changed" }]);
  });

  it("makes do with what it doesn't know of a newer one's", () => {
    const { results, errors, events } = read(newerMessages);
    expect(results).toMatchObject([
      { thread: { id: "t1", state: "idle" } },
      { before: 1 },
      { subAgents: [{ id: "s1", state: "finished" }], sideThreads: [] },
    ]);
    expect(errors.map((e) => readRpcError(e as never))).toEqual([
      { code: "failed", message: "Put the kettle on" },
    ]);
    const known = events.map((e) => e && readThreadEvent(e as never)?.type);
    expect(known).toEqual([undefined, null, undefined, "agent_switch"]);
  });

  const entries = (messages: unknown) =>
    (messages as HostMessage[]).flatMap((m) =>
      m.type === "response" && METHODS[m.id] === "threads.history"
        ? messagesToEntries(
            readTranscript((m.result as { items: TranscriptItem[] }).items),
          )
        : [],
    );

  it("shows today's desktop's transcript as the window does", () => {
    const shown = entries(hostMessages);
    expect(shown.map((e) => e.kind)).toEqual([
      ...["text", "thinking", "text", "tool", "tool", "status", "plan"],
      ...["plan", "compaction", "compaction", "agent_switch", "note", "note"],
      ...["turn_start", "turn_start", "text", "text"],
    ]);
    expect(shown[0]).toMatchObject({
      content: "Fix the login form",
      threads: ["t2"],
      attachments: [{ name: "login.png" }, {}, { kind: "binary" }],
      report: { costs: [{ unit: "USD" }, {}], model: { auto: true } },
      time: 1_700_000_001_000,
    });
    expect(shown[3]).toMatchObject({
      callId: "c1",
      toolKind: "read",
      result: "export function Login() {}",
    });
    // Its own result, not the next one there is.
    expect(shown[4]).not.toHaveProperty("result");
    expect(shown[10]).toMatchObject({ change: { handoff: "handedOff" } });
    expect(shown[15]).toMatchObject({ from: "t2" });
    expect(shown[16]).toMatchObject({ durationSeconds: 74 });
  });

  it("shows what it can of a newer one's", () => {
    expect(entries(newerMessages)).toMatchObject([
      { kind: "text", attachments: [{ kind: "binary", name: "cube" }] },
      { kind: "tool", name: "dance", result: "Danced" },
      { kind: "plan", plan: { entries: [{ status: "pending" }] } },
      { kind: "plan", plan: { text: "Dance", approval: null } },
      { kind: "agent_switch" },
    ]);
  });

  it("knows the feature each belongs to", () => {
    const hello = clientMessages.find((m) => m.type === "hello");
    const names = clientMessages.flatMap((m) => m.method ?? m.topic ?? []);
    expect(names).toContain("threads.get");
    for (const name of names) {
      expect(hello?.features).toContain(featureOf(name as "threads.get"));
    }
  });
});

describe("parseHostAddress", () => {
  it.each([
    ["192.168.1.20:4000", "192.168.1.20:4000"],
    [" laptop.tail1234.ts.net:4000 ", "laptop.tail1234.ts.net:4000"],
    ["ws://100.101.102.103:4000/remote", "100.101.102.103:4000"],
    ["[fd7a:115c::1]:4000", "[fd7a:115c::1]:4000"],
  ])("reads %s", (text, address) => {
    expect(parseHostAddress(text)).toEqual({ ok: true, address });
  });

  it.each(["", "192.168.1.20", "a b:4000", "laptop:0", "laptop:70000"])(
    "refuses %j",
    (text) => {
      expect(parseHostAddress(text).ok).toBe(false);
    },
  );
});
