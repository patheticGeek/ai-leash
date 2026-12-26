import { describe, expect, it } from "vitest";
import hostMessages from "../../../../crates/protocol/fixtures/host.json" with {
  type: "json",
};
import newerMessages from "../../../../crates/protocol/fixtures/newer/host.json" with {
  type: "json",
};
import olderMessages from "../../../../crates/protocol/fixtures/older/host.json" with {
  type: "json",
};
import {
  applyHostMessage,
  EMPTY_REMOTE_STATE,
  type HostMessage,
  olderApp,
  parseHostAddress,
  promptThreadId,
  pushedLists,
  type RemotePrompt,
  type RemoteThread,
  supports,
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

describe("pushedLists", () => {
  it("has the host API's threads and projects", () => {
    const loose: RemoteThread = {
      ...thread,
      id: "b",
      title: null,
      projectId: null,
      projectName: null,
      taskNumber: null,
      state: "idle",
      runningSince: null,
      runningSubAgents: 1,
    };
    const projects = [{ id: "p", name: "studio", lastOpenedAt: 90 }];
    const lists = pushedLists({ projects, threads: [thread, loose] });
    expect(lists.projects).toEqual(projects);
    expect(lists.threads).toEqual([
      {
        id: "a",
        title: "Fix the build",
        projectId: "p",
        taskId: "3",
        taskNumber: 3,
        state: "running",
        runningSince: 100,
        updatedAt: 100,
      },
      { id: "b", state: "idle", runningSubAgents: 1, updatedAt: 100 },
    ]);
  });

  it("has the projects only a thread knows of", () => {
    const later = { ...thread, id: "b", updatedAt: 200 };
    const { projects } = pushedLists({
      projects: [],
      threads: [later, thread],
    });
    expect(projects).toEqual([{ id: "p", name: "studio", lastOpenedAt: 200 }]);
  });
});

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
    const { projects, threads, prompts } = played(hostMessages);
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

  it("knows what there is to ask for, through a snapshot", () => {
    const welcome = hostMessages.find((m) => m.methods);
    const snapshot = hostMessages.find((m) => m.type === "snapshot");
    expect(played([welcome, snapshot])).toMatchObject({
      methods: ["projects.list", "threads.send"],
      topics: ["projects", "thread"],
    });
    expect(supports(played([welcome]), "threads.send")).toBe(true);
    expect(supports(played([welcome]), "thread")).toBe(true);
    expect(supports(played([welcome]), "threads.stop")).toBe(false);
    // It's another build now.
    const older = played([welcome, olderMessages[0]]);
    expect(older.methods).toBeNull();
    expect(supports(older, "threads.send")).toBe(false);
  });

  it("knows what this phone may do, and the least if it isn't clear", () => {
    const access = (...messages: unknown[]) => played(messages).access.level;
    const change = hostMessages.find((m) => m.type === "access");
    const snapshot = hostMessages.find((m) => m.type === "snapshot");
    expect(access()).toBe("read");
    expect(access(change, snapshot)).toBe("read_write");
    expect(access(change, olderMessages[0])).toBe("read");
    const newer = newerMessages.find((m) => m.type === "access");
    expect(access(change, newer)).toBe("read");
  });

  it("fills in what an older one leaves out", () => {
    const { projects, threads, prompts } = played(olderMessages);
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
    const { projects, threads, prompts } = played(newerMessages);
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

  it("drops a prompt that doesn't say what it's about", () => {
    const prompt = { kind: "signature", document: "x" };
    expect(played([{ type: "prompt", prompt }]).prompts).toEqual([]);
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

describe("olderApp", () => {
  it("is the one whose newest version is lower", () => {
    expect(olderApp({ phone: 1, computer: 2 })).toBe("phone");
    expect(olderApp({ phone: 3, computer: 2 })).toBe("computer");
  });

  it("is neither with the same one, or before the computer has said", () => {
    expect(olderApp({ phone: 2, computer: 2 })).toBeNull();
    expect(olderApp(null)).toBeNull();
    // From a plugin that doesn't say.
    expect(olderApp(undefined)).toBeNull();
  });
});
