import { createThreadStreams } from "@ai-leash/client/threads";
import {
  MAX_MESSAGE_BYTES,
  type RemoteThread,
  type TranscriptItem,
} from "@ai-leash/core/remote";
import { expect, it, vi } from "vitest";
import { type HostClient, RemoteError } from "../link/hostClient";
import { createFakeTransport } from "./fakeTransport";
import { createRemoteHost } from "./remoteHost";
import { createClientTransport } from "./remoteTransport";

const thread: RemoteThread = {
  id: "a",
  title: "Fix the build",
  projectId: "p",
  projectName: "studio",
  taskNumber: 12,
  state: "running",
  runningSince: 1,
  lastReplyAt: null,
  updatedAt: 2,
};
const lists = () => ({
  threads: [thread],
  projects: [{ id: "p", name: "studio", lastOpenedAt: 3 }],
});

const user = (id: number, text: string): TranscriptItem => ({
  type: "user",
  id,
  at: id,
  text,
});
const reply = (id: number, text: string): TranscriptItem => ({
  type: "reply",
  id,
  at: id,
  text,
});

it("asks the computer, and passes on what it refuses", async () => {
  const get = vi.fn((_params: { threadId: string }) => ({ thread }));
  const { transport } = createFakeTransport({ "threads.get": get });
  const { threads } = createRemoteHost(transport, lists);
  const summary = { id: "a", projectRoot: "p", taskNumber: 12 };
  expect(await threads.list()).toMatchObject([summary]);
  expect(await threads.listProjects()).toMatchObject([
    { rootPath: "p", name: "studio" },
  ]);
  expect(await threads.get("a")).toMatchObject(summary);
  expect(get).toHaveBeenCalledWith({ threadId: "a" });
  const refuse = (code: string) =>
    get.mockImplementationOnce(() => {
      throw { code, message: "No" };
    });
  refuse("not_found");
  expect(await threads.get("gone")).toBeNull();
  refuse("not_allowed");
  await expect(threads.get("a")).rejects.toMatchObject({ code: "not_allowed" });
  await expect(threads.loadHistory("a")).rejects.toThrow("Unknown method");
});

it("asks what finishing a thread would lose, and then for it to be lost", async () => {
  const setDone = vi.fn(({ confirmedTaskId }: { confirmedTaskId?: string }) =>
    confirmedTaskId
      ? {}
      : {
          needsConfirmation: {
            taskId: "t",
            taskNumber: 12,
            uncommitted: [" M a.ts"],
            unmergedCommits: [],
          },
        },
  );
  const { transport } = createFakeTransport({
    "thread_actions.set_done": setDone,
  });
  const { threadActions, threads } = createRemoteHost(transport, () => ({
    ...lists(),
    threads: [{ ...thread, isDone: true }],
  }));
  expect(await threads.list()).toMatchObject([{ done: true }]);
  expect(await threadActions.setDone("a", true)).toEqual({
    task: { id: "t", number: 12 },
    changes: { uncommitted: [" M a.ts"], unmergedCommits: [] },
  });
  expect(setDone).toHaveBeenLastCalledWith({ threadId: "a", isDone: true });
  expect(await threadActions.setDone("a", true, "t")).toBeNull();
  expect(setDone).toHaveBeenLastCalledWith({
    threadId: "a",
    isDone: true,
    confirmedTaskId: "t",
  });
});

it("deals with usage limits, each by its own method", async () => {
  const asked = vi.fn(() => ({}));
  const { transport } = createFakeTransport({
    "usage.quota": () => ({
      agents: [
        { agent: { id: "claude", name: "Claude" }, asOf: 60, pools: [] },
      ],
    }),
    "usage.resume_at_reset": asked,
    "usage.resume_now": asked,
    "usage.dismiss_limit": asked,
    "usage.forget_limit": asked,
  });
  const { usage } = createRemoteHost(transport, lists);
  expect(await usage.listQuotas()).toEqual([
    { agentId: "claude", agentLabel: "Claude", receivedAt: 60_000, pools: [] },
  ]);
  await usage.resumeAtReset("a");
  await usage.resumeNow("b");
  await usage.dismissLimit("c");
  await usage.forgetLimit("d");
  expect(asked.mock.calls).toEqual(
    ["a", "b", "c", "d"].map((threadId) => [{ threadId }]),
  );
});

it("stops a background terminal by its own id", async () => {
  const stop = vi.fn(() => ({}));
  const { transport } = createFakeTransport({
    "thread_actions.stop_terminal": stop,
  });
  const { threadActions } = createRemoteHost(transport, lists);
  await threadActions.stopTerminal("ab12");
  expect(stop.mock.calls).toEqual([[{ terminalId: "ab12" }]]);
});

it("reads how full the context is and the limit it waits on", async () => {
  const { transport } = createFakeTransport({
    "threads.status": () => ({
      usage: { promptTokens: 5 },
      rateLimit: { message: "Slow down", resetsAt: 60, resumes: true },
    }),
  });
  const { threads } = createRemoteHost(transport, lists);
  expect(await threads.getContextUsage("a")).toMatchObject({ promptTokens: 5 });
  expect(await threads.getRateLimitResume("a")).toEqual({
    message: "Slow down",
    resetAt: 60_000,
    armed: true,
  });
});

it("passes on the events asked for, less those it doesn't know", () => {
  const { transport, emit, subscribed } = createFakeTransport({});
  const { threads } = createRemoteHost(transport, lists);
  const onEvent = vi.fn();
  const onReplaced = vi.fn();
  const all = threads.subscribe("a", { onEvent, onReplaced });
  const some = threads.subscribe("a", { types: ["done"], onEvent });
  emit("thread:a", { type: "text", text: "Hello" });
  emit("thread:a", { type: "from_a_newer_computer" } as never);
  expect(onEvent.mock.calls).toEqual([[{ type: "chunk", payload: "Hello" }]]);
  emit("thread:a", { type: "history_changed" });
  expect(onReplaced).toHaveBeenCalledTimes(1);
  all.close();
  some.close();
  expect(subscribed()).toEqual([]);
});

it("writes through the computer's queue, which says what's in it", async () => {
  const send = vi.fn((_params: object) => ({}));
  const move = vi.fn((_params: object) => ({}));
  const { transport, emit, reconnect } = createFakeTransport({
    "compose.send": send,
    "compose.queue_move": move,
    "compose.queue": () => ({ messages: [{ id: 4, text: "Next" }] }),
    "compose.compact": () => ({}),
    "compose.files": () => ({ files: [{ path: "a.ts" }] }),
    "compose.threads": () => ({
      threads: [
        { id: "s", isSide: true },
        { id: "b", isBoard: true },
      ],
    }),
  });
  const { compose } = createRemoteHost(transport, lists);
  const message = { threadId: "a", text: "Hi", attachments: [], agent: null };
  await compose.send(message);
  await compose.queue({ ...message, attachments: ["f"] });
  expect(send.mock.calls).toEqual([
    [{ threadId: "a", text: "Hi" }],
    [{ threadId: "a", text: "Hi", attachments: ["f"] }],
  ]);
  await compose.moveQueued({ threadId: "a", id: 4 }, 0);
  expect(move).toHaveBeenCalledWith({ threadId: "a", messageId: 4, index: 0 });
  const next = { id: 4, text: "Next", attachments: [], error: null };
  expect(await compose.listQueue("a")).toMatchObject([next]);
  expect(await compose.compact("a", null)).toBeNull();
  const from = { threadId: "a", checkoutPath: null };
  expect(await compose.searchFiles("a", from)).toEqual([
    { path: "a.ts", isDir: false },
  ]);
  expect(await compose.listMentionThreads("a")).toEqual([
    { id: "s", title: null, taskNumber: null, role: "side" },
    { id: "b", title: null, taskNumber: null, role: "project" },
  ]);

  const onQueue = vi.fn();
  const onMissed = vi.fn();
  compose.subscribeQueue("a", onQueue, onMissed);
  emit("compose:a", { type: "options_changed" });
  expect(onQueue).not.toHaveBeenCalled();
  emit("compose:a", { type: "queue", messages: [{ id: 4, text: "Next" }] });
  expect(onQueue.mock.calls[0][0]).toMatchObject([next]);
  reconnect();
  expect(onMissed).toHaveBeenCalledTimes(1);
});

it("starts a thread where it was told to", async () => {
  const start = vi.fn(({ threadId }: { threadId: string }) => ({ threadId }));
  const checkouts = vi.fn((_params: { projectId?: string }) => ({
    main: { branch: "main" },
    worktrees: [{ path: "/w/dark" }],
    branches: ["main"],
  }));
  const files = vi.fn(() => ({ files: [{ path: "src/app.ts" }] }));
  const { transport } = createFakeTransport({
    "new_thread.start": start,
    "new_thread.checkouts": checkouts,
    "new_thread.files": files,
  });
  const { newThread } = createRemoteHost(transport, lists);
  expect(await newThread.listCheckouts("p")).toEqual({
    branch: "main",
    changedFiles: 0,
    worktrees: [{ path: "/w/dark", branch: null }],
    branches: ["main"],
  });
  // It has no git.
  checkouts.mockReturnValueOnce({ worktrees: [], branches: [] } as never);
  expect(await newThread.listCheckouts("q")).toBeNull();

  const place = { projectRoot: "p", worktreePath: "/w/dark" };
  expect(await newThread.searchFiles("app", place)).toEqual([
    { path: "src/app.ts", isDir: false },
  ]);
  expect(files).toHaveBeenCalledWith({
    projectId: "p",
    worktree: "/w/dark",
    query: "app",
  });

  await newThread.start({
    threadId: "t",
    projectRoot: "p",
    worktreePath: null,
    newWorktree: { branch: "dark", base: "main" },
    picks: { agent: "claude" },
    text: "Add a dark theme",
    attachments: ["f1"],
  });
  expect(start).toHaveBeenLastCalledWith({
    threadId: "t",
    projectId: "p",
    newWorktree: { branch: "dark", base: "main" },
    agent: "claude",
    text: "Add a dark theme",
    attachments: ["f1"],
  });
  // Without a project, and a command instead of a message.
  await newThread.start({
    threadId: "u",
    projectRoot: null,
    worktreePath: null,
    picks: {},
    text: "!ls",
    attachments: [],
    command: "ls",
  });
  expect(start).toHaveBeenLastCalledWith({ threadId: "u", command: "ls" });
});

it("sends a file in pieces that fit in a message", async () => {
  const size = 1_200_000;
  const bytes = Uint8Array.from({ length: size }, (_, i) => i % 251);
  const pieces: { offset: number; data: string }[] = [];
  const discard = vi.fn((_params: { id: string }) => ({}));
  let started = 0;
  const { transport } = createFakeTransport({
    "compose.upload_start": () => ({ uploadId: `u${++started}` }),
    "compose.upload_piece": ({ offset, data }) => {
      pieces.push({ offset, data });
      return {};
    },
    "compose.upload_finish": () => ({
      attachment: {
        id: "f",
        kind: "image",
        name: "photo.jpg",
        mime: "image/jpeg",
        size,
      },
    }),
    "compose.upload_discard": discard,
  });
  const { compose } = createRemoteHost(transport, lists);
  const file = {
    name: "photo.jpg",
    size,
    read: async (start: number, end: number) => bytes.slice(start, end),
  };
  const progress: number[] = [];
  const attached = await compose.attach(file, {
    onProgress: (done) => progress.push(done),
  });
  expect(attached).toMatchObject({ id: "f", isRemote: true });
  let sent = 0;
  for (const { offset, data } of pieces) {
    expect(offset).toBe(sent);
    expect(data.length).toBeLessThan(MAX_MESSAGE_BYTES * 0.9);
    const piece = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    expect(piece).toEqual(bytes.slice(offset, offset + piece.length));
    sent += piece.length;
  }
  expect(sent).toBe(size);
  expect(pieces.length).toBe(3);
  expect(progress.at(-1)).toBe(1);
  expect(discard).not.toHaveBeenCalled();

  // Called off after the first piece.
  pieces.length = 0;
  const signal = { aborted: false };
  const onProgress = () => {
    signal.aborted = true;
  };
  await expect(compose.attach(file, { signal, onProgress })).rejects.toThrow();
  expect(pieces.length).toBe(1);
  expect(discard).toHaveBeenCalledWith({ id: "u2" });
});

it("has a project's board, and says only what's changed of a task", async () => {
  const done = vi.fn((_params: object) => ({}));
  const finish = vi.fn((params: { isConfirmed?: true }) =>
    params.isConfirmed
      ? {}
      : {
          needsConfirmation: {
            taskId: "k12",
            taskNumber: 12,
            uncommitted: ["?? a"],
            unmergedCommits: [],
          },
        },
  );
  const start = vi.fn((_params: object) => ({ threadId: "t" }));
  const card = {
    id: "k12",
    number: 12,
    title: "Fix it",
    status: "todo",
    priority: "high",
    createdAt: 1,
    updatedAt: 1,
  } as const;
  const { transport, emit } = createFakeTransport({
    "board.get": () => ({
      tasks: [card, { ...card, id: "k13", number: 13, size: "m" }],
      epics: [{ id: "e", title: "Sign-in", color: "#a855f7" }],
      doneCount: 0,
    }),
    "board.update_task": done,
    "board.move_task": done,
    "board.start_task": start,
    "board.finish_task": finish,
  });
  const { board } = createRemoteHost(transport, lists);
  const { tasks, epics } = await board.get("p");
  expect(tasks).toMatchObject([
    { number: 12, size: null, epicId: null, projectId: "p" },
    { number: 13, size: "m" },
  ]);
  expect(tasks[0].position).toBeLessThan(tasks[1].position);
  expect(epics).toMatchObject([{ title: "Sign-in", archived: false }]);

  await board.updateTask("k12", { size: null, status: "review" });
  await board.moveTask("k12", "review", "k13");
  const agent = { modelBackendId: "claude", permissionMode: "ask-first" };
  await board.updateTask("k12", { agent } as never);
  expect(done.mock.calls.flat()).toEqual([
    { taskId: "k12", size: null },
    { taskId: "k12", status: "review" },
    { taskId: "k12", status: "review", beforeTaskId: "k13" },
    { taskId: "k12", agent: { agent: "claude", permission: "ask_first" } },
  ]);

  expect(await board.startTask("k12", null)).toBe("t");
  await board.startTask("k12", { backendId: "claude", effort: null });
  expect(start.mock.calls.flat()).toEqual([
    { taskId: "k12" },
    { taskId: "k12", agent: { agent: "claude" } },
  ]);
  const changes = { uncommitted: ["?? a"], unmergedCommits: [] };
  expect(await board.finishTask("k12")).toEqual(changes);
  expect(await board.finishTask("k12", { isConfirmed: true })).toBeNull();

  const onChange = vi.fn();
  await board.subscribe("p", onChange).ready;
  emit("board:p", { type: "changed" });
  expect(onChange).toHaveBeenCalledOnce();
});

// The transcript both apps share, over the phone's connection.
it("keeps a thread's transcript over a lost connection", async () => {
  let items = [user(3, "Fix it")];
  const { transport, emit, reconnect, subscribed } = createFakeTransport({
    "threads.history": ({ before }) =>
      before === undefined
        ? { items, before: 3 }
        : { items: [user(1, "Hello"), reply(2, "Hi")] },
    "threads.status": () => ({}),
  });
  const streams = createThreadStreams(createRemoteHost(transport, lists), {
    isRunning: () => true,
    keepsLateHistory: true,
  });
  const texts = () =>
    streams
      .getState("a")
      .entries.map((e) => (e.kind === "text" ? e.content : e.kind));

  const release = streams.retain("a", { start: true });
  await vi.waitFor(() => expect(texts()).toEqual(["Fix it"]));
  emit("thread:a", { type: "text", text: "Look" });
  await vi.waitFor(() => expect(texts()).toEqual(["Fix it", "Look"]));
  streams.loadOlder("a");
  const older = ["Hello", "Hi"];
  await vi.waitFor(() => expect(texts()).toEqual([...older, "Fix it", "Look"]));
  expect(streams.getState("a").hasOlder).toBe(false);

  items = [...items, reply(4, "Looking")];
  reconnect();
  await vi.waitFor(() =>
    expect(texts()).toEqual([...older, "Fix it", "Looking"]),
  );

  release();
  await vi.waitFor(() => expect(subscribed()).toEqual([]));
});

it("tells the first start of a subscription from the ones after it", async () => {
  let listener: Parameters<HostClient["subscribe"]>[2] = { onEvent: () => {} };
  const close = vi.fn();
  const client = {
    subscribe: (_id: string, _topic: string, l: typeof listener) => {
      listener = l;
      return close;
    },
  } as unknown as HostClient;
  const transport = createClientTransport(client, "c1");
  const onMissed = vi.fn();
  const first = transport.subscribe("thread:a", () => {}, onMissed);
  listener.onStart?.();
  await first.ready;
  expect(onMissed).not.toHaveBeenCalled();
  listener.onStart?.();
  expect(onMissed).toHaveBeenCalledTimes(1);
  first.close();
  expect(close).toHaveBeenCalled();

  // Refused, until a later connection takes it.
  const refused = transport.subscribe("thread:a", () => {}, onMissed);
  listener.onError?.(new RemoteError("unsupported", "Update AI Leash"));
  await expect(refused.ready).rejects.toThrow("Update AI Leash");
  listener.onStart?.();
  expect(onMissed).toHaveBeenCalledTimes(2);
});

const file = (path: string, version: string) => ({
  path,
  change: "modified" as const,
  additions: 1,
  deletions: 0,
  version,
});

it("puts a diff's pages together", async () => {
  const files = vi.fn(({ after }: { after?: string }) =>
    after
      ? { files: [file("b.ts", "1")] }
      : { files: [file("a.ts", "1")], after: "a.ts", threadId: "a" },
  );
  const { transport } = createFakeTransport({ "review.files": files });
  const { review } = createRemoteHost(transport, lists);
  const ofThread = { threadId: "a", projectRoot: null, checkoutPath: null };
  const diff = await review.getDiff(ofThread, "branch");
  expect(diff?.files.map((f) => [f.path, f.hunks])).toEqual([
    ["a.ts", []],
    ["b.ts", []],
  ]);
  expect(files).toHaveBeenLastCalledWith({
    threadId: "a",
    source: "branch",
    after: "a.ts",
  });
  files.mockReturnValueOnce({ files: [], isNotARepository: true } as never);
  const ofProject = { threadId: null, projectRoot: "p", checkoutPath: null };
  expect(await review.getDiff(ofProject, "uncommitted")).toBeNull();
  expect(files).toHaveBeenLastCalledWith({
    projectId: "p",
    source: "uncommitted",
  });
});

it("reads a file from its start again when it changes between its pages", async () => {
  let version = "1";
  const read = vi.fn(({ after }: { after?: number }) => {
    const page = {
      file: file("a.ts", version),
      hunks: [
        {
          header: "@@ -1 +1,2 @@",
          text: after ? "+two" : `+one, v${version}`,
          ...(after ? { isContinued: true } : {}),
        },
      ],
      ...(after ? {} : { after: 1 }),
    };
    version = "2";
    return page;
  });
  const { transport } = createFakeTransport({ "review.file": read });
  const { review } = createRemoteHost(transport, lists);
  const load = () =>
    review.getFileDiff(
      { threadId: "a", projectRoot: null, checkoutPath: null },
      "uncommitted",
      { path: "a.ts", origPath: null },
    );
  expect(await load()).toMatchObject({
    version: "2",
    hunks: [{ header: "@@ -1 +1,2 @@", text: "+one, v2\n+two" }],
  });
  expect(read).toHaveBeenCalledTimes(4);
  read.mockImplementationOnce(() => {
    throw { code: "not_found", message: "Gone" };
  });
  expect(await load()).toBeNull();
});

const ofThread = { threadId: "a", projectRoot: null, checkoutPath: null };

it("puts a folder's and the changes' pages together", async () => {
  const { transport } = createFakeTransport({
    // What moved to the next page meanwhile is there once.
    "files.list": ({ after }: { after?: number }) =>
      after
        ? { entries: [{ name: "a.ts" }, { name: "b.db", isBinary: true }] }
        : {
            entries: [{ name: "lib", isDir: true }, { name: "a.ts" }],
            after: 2,
          },
    "files.changes": ({ after }: { after?: string }) =>
      after
        ? { files: [{ path: "dist", isDir: true }] }
        : { files: [{ path: "a.ts", change: "added" }], after: "a.ts" },
  });
  const { files } = createRemoteHost(transport, lists);
  const entries = await files.listFolder(ofThread, "src");
  expect(entries.map((e) => [e.path, e.isDir, e.canOpen])).toEqual([
    ["src/lib", true, true],
    ["src/a.ts", false, true],
    ["src/b.db", false, false],
  ]);
  expect(await files.getChanges(ofThread)).toMatchObject({
    files: [{ path: "a.ts", change: "added" }],
    ignored: [{ path: "dist", isDir: true }],
  });
});

it("reads a file's bytes in pieces of one version, until it's called off", async () => {
  const pieces = ["QUJD", "REU="];
  let version = "1";
  const read = vi.fn(({ offset }: { offset: number }) => {
    const piece = { data: pieces[offset / 3], size: 5, version };
    version = "2";
    return piece;
  });
  const { transport } = createFakeTransport({ "files.bytes": read });
  const { files } = createRemoteHost(transport, lists);
  const onProgress = vi.fn();
  const bytes = await files.readBytes(ofThread, "a.png", { onProgress });
  expect(new TextDecoder().decode(bytes)).toBe("ABCDE");
  // It changed after the first piece, so it was read from its start again.
  expect(read.mock.calls.map(([{ offset }]) => offset)).toEqual([0, 3, 0, 3]);
  expect(onProgress).toHaveBeenLastCalledWith(3 / 5, 5);

  read.mockClear();
  const stop = new AbortController();
  const reading = files.readBytes(ofThread, "a.png", {
    signal: stop.signal,
    onProgress: () => stop.abort(),
  });
  await expect(reading).rejects.toThrow();
  expect(read).toHaveBeenCalledOnce();
});

it("puts the pages of the branches together, and says what's done to them", async () => {
  const asked: unknown[] = [];
  const done =
    <T>(method: string, result: T) =>
    (params: unknown): T => {
      asked.push([method, params]);
      return result;
    };
  const { transport } = createFakeTransport({
    "git.branches": ({ after }: { after?: number }) =>
      after
        ? { branches: [{ name: "main" }, { name: "old" }] }
        : { branches: [{ name: "fix", isCurrent: true }], after: 1 },
    "git.worktrees": () => ({ worktrees: [], isNotARepository: true }),
    "git.switch": done("switch", {}),
    "git.create_worktree": done("create", { path: "/w/new" }),
    "git.delete_worktree": done("delete", {}),
    "git.delete_branch": done("delete branch", {}),
  });
  const { git } = createRemoteHost(transport, lists);
  expect(await git.listBranches(ofThread)).toEqual([
    { name: "fix", isCurrent: true },
    { name: "main", isCurrent: false },
    { name: "old", isCurrent: false },
  ]);
  expect(await git.listWorktrees(ofThread)).toBeNull();
  await git.switchBranch(ofThread, "main", null);
  await git.switchBranch(ofThread, "new", "main");
  const worktree = { threadId: null, projectRoot: "p", checkoutPath: "/w/new" };
  await git.switchBranch(worktree, "main", null);
  expect(await git.createWorktree(ofThread, "new", null)).toBe("/w/new");
  await git.deleteWorktree(ofThread, "/w/new", false);
  await git.deleteBranch(ofThread, "new", true);
  expect(asked).toEqual([
    ["switch", { threadId: "a", branch: "main" }],
    ["switch", { threadId: "a", branch: "new", base: "main" }],
    ["switch", { projectId: "p", worktreePath: "/w/new", branch: "main" }],
    ["create", { threadId: "a", branch: "new" }],
    ["delete", { threadId: "a", path: "/w/new" }],
    ["delete branch", { threadId: "a", branch: "new", isForced: true }],
  ]);
});

it("changes only what it's told of the computer's preferences", async () => {
  const unset = {
    agent: "",
    model: "",
    effort: "",
    mode: "",
    permission: "ask_first" as const,
  };
  const now = {
    sideThreads: unset,
    projectThreads: unset,
    taskThreads: {
      ...unset,
      agent: "claude",
      permission: "full_access" as const,
    },
    autoResumeOnLimit: true,
    ideCommand: "code",
    watcherExclude: ["dist"],
    onboardingDone: true,
  };
  const set = vi.fn(() => now);
  const { transport } = createFakeTransport({
    "preferences.get": () => now,
    "preferences.set": set,
  });
  const { preferences } = createRemoteHost(transport, lists);
  expect(await preferences.get()).toMatchObject({
    taskThreadDefaultBackend: "claude",
    taskThreadDefaultPermission: "full-access",
    sideThreadDefaultBackend: "",
    ideCommand: "code",
  });
  await preferences.set({ sideThreadDefaultModel: "opus" });
  expect(set).toHaveBeenCalledWith({ sideThreads: { model: "opus" } });
});

it("keeps drafts with the computer, and drops those of a thread that's gone", async () => {
  const set = vi.fn(({ text, updatedAt }) => ({ draft: { text, updatedAt } }));
  const { transport, emit, reconnect } = createFakeTransport({
    "drafts.get": ({ projectId }) =>
      projectId ? { draft: { text: "A page", updatedAt: 4 } } : {},
    "drafts.set": set,
  });
  const { drafts } = createRemoteHost(transport, lists);
  expect(await drafts.get({ projectId: null })).toBeNull();
  expect(await drafts.get({ projectId: "p" })).toEqual({
    text: "A page",
    attachments: [],
    updatedAt: 4,
  });
  const draft = { text: "Fix", attachments: [], updatedAt: 5 };
  expect(await drafts.set({ threadId: "a" }, draft)).toEqual(draft);
  expect(set).toHaveBeenCalledWith({
    threadId: "a",
    text: "Fix",
    updatedAt: 5,
  });
  set.mockImplementationOnce(() => {
    throw Object.assign(new Error("Gone"), { code: "not_found" });
  });
  expect(await drafts.set({ threadId: "a" }, draft)).toEqual({
    ...draft,
    text: "",
  });

  const onChange = vi.fn();
  const onMissed = vi.fn();
  drafts.subscribe({ threadId: "a" }, onChange, onMissed);
  emit("drafts:thread:a", { type: "changed", updatedAt: 6 });
  expect(onChange).toHaveBeenCalledWith(6);
  reconnect();
  expect(onMissed).toHaveBeenCalled();
});
