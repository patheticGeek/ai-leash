import { describe, expect, it } from "vitest";
import {
  applyHostMessage,
  EMPTY_REMOTE_STATE,
  type HostMessage,
  parseHostAddress,
  promptThreadId,
  type RemotePrompt,
  type RemoteThread,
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
