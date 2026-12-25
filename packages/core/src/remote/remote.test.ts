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
  draftPlace,
  draftsTopic,
  EMPTY_REMOTE_STATE,
  featureOf,
  type HostMessage,
  joinHunks,
  olderApp,
  parseHostAddress,
  promptThreadId,
  type RemoteMethod,
  type RemoteMethods,
  type RemotePreferences,
  type RemotePrompt,
  type RemoteThread,
  readBranch,
  readComment,
  readDiffFile,
  readDraft,
  readFolderEntry,
  readGitStatus,
  readPreferences,
  readQueue,
  readQuota,
  readResult,
  readRpcError,
  readTaskAgent,
  readThreadEvent,
  readTopicEvent,
  readTranscript,
  readWorktree,
  type TranscriptItem,
  waitingCount,
  writePreferences,
  writeTaskAgent,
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

  it("counts the done threads, if the desktop does", () => {
    const done = { count: 3, taskCount: 1, version: "a" };
    expect(play(snapshot).done).toBeNull();
    expect(play({ ...snapshot, done }).done).toEqual(done);
    const more = { ...done, count: 4, version: "b" };
    expect(
      play({ ...snapshot, done }, { type: "done_threads", done: more }).done,
    ).toEqual(more);
    // One that no longer says.
    expect(play({ ...snapshot, done }, snapshot).done).toBeNull();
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
    const read = {
      results: [],
      errors: [],
      events: [],
      composed: [],
      boards: [],
      reviews: [],
      drafts: [],
    } as {
      results: unknown[];
      errors: unknown[];
      events: unknown[];
      composed: unknown[];
      boards: unknown[];
      reviews: unknown[];
      drafts: unknown[];
    };
    for (const m of messages as HostMessage[]) {
      if (m.type === "response" && m.error) read.errors.push(m.error);
      else if (m.type === "response") {
        read.results.push(readResult(METHODS[m.id], m.result));
      } else if (m.type === "event") {
        const event = readTopicEvent(m.topic as "thread:t1", m.payload);
        if (m.topic.startsWith("compose:")) read.composed.push(event);
        else if (m.topic.startsWith("board:")) read.boards.push(event);
        else if (m.topic.startsWith("review:")) read.reviews.push(event);
        else if (m.topic.startsWith("drafts:")) read.drafts.push(event);
        else read.events.push(event);
      }
    }
    return read;
  };

  it("reads today's desktop's answers and events", () => {
    const { results, errors, events } = read(hostMessages);
    const thread = { id: "t3", state: "failed" };
    expect(results.slice(0, 7)).toMatchObject([
      { thread },
      { before: 1 },
      { items: [] },
      { usage: { promptTokens: 42_000 }, rateLimit: { resumes: true } },
      {
        subAgents: [{ state: "running" }, {}, {}],
        sideThreads: [{}, {}],
        terminals: [{ threadId: "s1", name: "Dev server" }, { threadId: "t1" }],
      },
      { threads: [{ id: "t4", isDone: true }], before: { id: "t4" } },
      { threads: [] },
    ]);
    expect(errors.map((e) => readRpcError(e as never).code)).toEqual([
      "unknown_method",
    ]);
    expect(events[0]).toMatchObject({ type: "thread", thread });
    // Every other one is something the transcript takes, but for the one that
    // says to read it again.
    const unread = events.filter((e) => !readThreadEvent(e as never));
    expect(unread).toEqual([events[0], { type: "history_changed" }]);
    // What the desktop's banners say, as the desktop's own events.
    expect(
      events.flatMap((e) => {
        const read = readThreadEvent(e as never);
        return read?.type.startsWith("acp_") ? [read] : [];
      }),
    ).toEqual([
      {
        type: "acp_session_restore_failed",
        payload: "The session wasn't found",
      },
      { type: "acp_history_truncated", payload: true },
    ]);
  });

  it("makes do with what it doesn't know of a newer one's", () => {
    const { results, errors, events, ...topics } = read(newerMessages);
    const { composed, boards, reviews, drafts } = topics;
    expect(results.slice(0, 3)).toMatchObject([
      { thread: { id: "t1", state: "idle" } },
      { before: 1 },
      {
        subAgents: [{ id: "s1", state: "finished" }],
        sideThreads: [],
        terminals: [{ id: "ab12" }],
      },
    ]);
    expect(errors.map((e) => readRpcError(e as never))).toEqual([
      { code: "failed", message: "Put the kettle on" },
    ]);
    const known = events.map((e) => e && readThreadEvent(e as never)?.type);
    expect(known).toEqual([undefined, null, undefined, "agent_switch"]);
    expect(composed).toEqual([null]);
    // Its card is still there to be seen.
    const card = { number: 18, status: "backlog", priority: "medium" };
    const board = results.at(-4) as RemoteMethods["board.get"]["result"];
    expect(board).toMatchObject({ tasks: [card], epics: [{ id: "e1" }] });
    expect(board.tasks[0]).not.toHaveProperty("size");
    expect(boards).toEqual([null]);
    // It changed, whatever that is.
    const diff = results.at(-3) as RemoteMethods["review.files"]["result"];
    expect(diff.files).toMatchObject([{ path: "a.ts", change: "modified" }]);
    expect(diff.files[0]).not.toHaveProperty("staging");
    expect(reviews).toEqual([null]);
    const changes = results.at(-2) as RemoteMethods["files.changes"]["result"];
    expect(readGitStatus(changes.files).files).toMatchObject([
      { change: "modified" },
    ]);
    expect(drafts).toEqual([null]);
    // It asks at least as often as that.
    const now = results.at(-1) as RemoteMethods["preferences.get"]["result"];
    expect(readPreferences(now).sideThreadDefaultPermission).toBe("ask-first");
  });

  it("reads a checkout's branches and worktrees", () => {
    const { g1, g2, g3, g4, g5, g6, g8 } = Object.fromEntries(
      hostMessages.flatMap((m) =>
        m.type === "response" && m.id?.startsWith("g")
          ? [[m.id, readResult(METHODS[m.id], m.result)]]
          : [],
      ),
    ) as Record<string, never>;
    const page = g1 as RemoteMethods["git.branches"]["result"];
    expect(page.after).toBe(2);
    expect(page.branches.map(readBranch)).toEqual([
      { name: "task/12-login", isCurrent: true },
      { name: "main", isCurrent: false },
    ]);
    expect(g2).toEqual({ branches: [{ name: "fix/login" }] });
    expect(g3).toMatchObject({ isNotARepository: true });
    const { worktrees } = g4 as RemoteMethods["git.worktrees"]["result"];
    expect(
      worktrees
        .map(readWorktree)
        .map((w) => [w.branch, w.isPrimary, w.isCurrent]),
    ).toEqual([
      ["main", true, false],
      ["task/12-login", false, true],
      [null, false, false],
    ]);
    expect(g5).toMatchObject({ worktrees: [], isNotARepository: true });
    expect(g6).toEqual({});
    expect(g8).toMatchObject({ path: expect.stringMatching(/fix-login$/) });
  });

  it("reads a checkout's files", () => {
    const { f1, f3, f4, f5, f6, f7, f8, f9, f10, f11 } = Object.fromEntries(
      hostMessages.flatMap((m) =>
        m.type === "response" && m.id?.startsWith("f")
          ? [[m.id, readResult(METHODS[m.id], m.result)]]
          : [],
      ),
    ) as Record<string, never>;
    const list = f1 as RemoteMethods["files.list"]["result"];
    expect(list.after).toBe(2);
    expect(list.entries.map((e) => readFolderEntry(e, "docs"))).toEqual([
      { name: "src", path: "docs/src", isDir: true, canOpen: true },
      {
        name: "AGENTS.md",
        path: "docs/AGENTS.md",
        isDir: false,
        canOpen: true,
      },
    ]);
    expect(f3).toEqual({ entries: [] });
    expect(f4).toMatchObject({ files: [{}, { isBinary: true }] });
    const [some, rest] = [f5, f6] as RemoteMethods["files.changes"]["result"][];
    expect(some.after).toBe("node_modules");
    expect(readGitStatus([...some.files, ...rest.files])).toEqual({
      files: [
        {
          path: "drafts",
          change: "untracked",
          isDir: true,
          isStaged: false,
          origPath: null,
        },
        {
          path: "src/auth/session.ts",
          change: "added",
          isDir: false,
          isStaged: true,
          origPath: null,
        },
      ],
      ignored: [{ path: "node_modules", isDir: true }],
    });
    expect(f7).toMatchObject({ isNotARepository: true });
    expect(f8).toMatchObject({ page: 0, pageCount: 1, lineCount: 3 });
    expect(f9).toMatchObject({ page: 1, firstLine: 3001, isCut: true });
    expect(f10).toMatchObject({ isBinary: true, text: "" });
    expect(f11).toMatchObject({ size: 5, version: "18a-5" });
  });

  it("reads what there is to write a message with", () => {
    const answers = hostMessages.flatMap((m) =>
      m.type === "response" && m.id?.startsWith("c")
        ? [[m.id, readResult(METHODS[m.id], m.result)] as const]
        : [],
    );
    const { c8, c13, c14, c15, c16, c17, c18, c21, c24, ...rest } =
      Object.fromEntries(answers) as Record<string, never>;
    // The rest only says that it's done, or gives an upload its id.
    expect(Object.values(rest).filter((r) => Object.keys(r).length)).toEqual([
      { uploadId: "u1" },
    ]);
    expect(answers).toHaveLength(24);
    expect(c24).toEqual({ seesImages: false });

    const { messages } = c8 as RemoteMethods["compose.queue"]["result"];
    expect(readQueue(messages)).toMatchObject([
      { id: 7, attachments: [], error: null, isCut: false },
      {
        id: 8,
        attachments: [{ name: "login.png", isRemote: true }],
        error: "Claude Code is turned off.",
        isCut: true,
      },
    ]);
    expect(c13).toMatchObject({
      agent: { id: "claude", name: "Claude Code" },
      effort: { value: "high", options: [{ name: "Low" }, { name: "High" }] },
      permission: "auto_review",
      commands: [{ name: "review", hint: "number" }, { name: "init" }],
    });
    expect(c14).toMatchObject({
      agents: [{ models: [{ value: "opus" }] }, { takesAnyModel: true }],
    });
    expect(c15).toMatchObject({ blocked: "Pick a model first.", model: "" });
    expect(c16).toMatchObject({ mode: { options: [{ value: "plan" }] } });
    expect(c17).toMatchObject({ files: [{}, { isDir: true }] });
    expect(c18).toMatchObject({
      threads: [{ taskNumber: 12 }, { isBoard: true }, { isSide: true }],
    });
    expect(c21).toMatchObject({ attachment: { id: "a1" } });
    expect(read(hostMessages).composed).toMatchObject([
      { type: "queue", messages: [{ id: 7 }, { id: 8 }] },
      { type: "options_changed" },
    ]);
  });

  it("reads what there is to start a thread with", () => {
    const answers = hostMessages.flatMap((m) =>
      m.type === "response" && m.id?.startsWith("n")
        ? [readResult(METHODS[m.id], m.result)]
        : [],
    );
    expect(answers).toMatchObject([
      { projects: [{ id: "p1", path: "~/code/studio" }, { name: "blog" }] },
      { agent: { id: "claude" }, permission: "auto_review", isExternal: true },
      { model: "qwen4" },
      { agents: [{ models: [{ value: "opus" }] }] },
      {
        main: { branch: "main", changedFiles: 2 },
        worktrees: [{ branch: "task/12-login" }, {}],
        branches: ["main", "task/12-login", "pricing"],
      },
      { worktrees: [], branches: [] },
      { agentsMd: ["Global AGENTS.md", "AGENTS.md"], skills: 1, actions: 3 },
      { files: [{ path: "src/login.tsx" }] },
      { threads: [{ id: "t2" }] },
      { threadId: expect.any(String) },
      { threadId: expect.any(String) },
    ]);
    // What a computer leaves out.
    expect(readResult("new_thread.starts_with", {})).toMatchObject({
      agentsMd: [],
      skills: 0,
    });
  });

  it("reads what came of doing something to a thread", () => {
    const answers = hostMessages.flatMap((m) =>
      m.type === "response" && m.id?.startsWith("a")
        ? [readResult(METHODS[m.id], m.result)]
        : [],
    );
    expect(answers).toEqual([
      {},
      {
        needsConfirmation: {
          taskId: "k12",
          taskNumber: 12,
          uncommitted: [" M src/login.tsx", "?? notes.md"],
          unmergedCommits: ["4fb30b9 Try a cache"],
        },
      },
      {},
      {},
      {},
      { sideThread: { id: expect.any(String), updatedAt: 1000 } },
      {},
      {},
    ]);
    // What a computer leaves out.
    const asked = { needsConfirmation: { taskId: "k1", taskNumber: 1 } };
    expect(readResult("thread_actions.set_done", asked)).toMatchObject({
      needsConfirmation: { uncommitted: [], unmergedCommits: [] },
    });
  });

  it("reads a board and its tasks", () => {
    const answers = hostMessages.flatMap((m) =>
      m.type === "response" && m.id?.startsWith("b")
        ? [[METHODS[m.id], readResult(METHODS[m.id], m.result)] as const]
        : [],
    );
    const of = (method: RemoteMethod) =>
      answers.flatMap(([m, answer]) => (m === method ? [answer] : []));
    expect(of("board.get")).toMatchObject([
      {
        tasks: [
          { number: 18, status: "todo" },
          { number: 12, size: "m", epicId: "e1", threadId: "t1" },
          { number: 9, completedAt: 1300 },
        ],
        epics: [{ title: "Sign-in" }, { isArchived: true }],
        doneCount: 21,
      },
      { tasks: [], isSharedCheckout: true },
    ]);
    expect(of("board.summaries")).toMatchObject([{ boards: [{ backlog: 7 }] }]);
    expect(of("board.task")).toMatchObject([
      {
        description: "Keep `next` across the redirect.",
        agent: { agent: "claude", permission: "auto_review" },
        thread: { model: "Opus", branch: expect.stringMatching(/^task\/12-/) },
      },
      { description: "", agent: {} },
      { thread: { agent: { name: "Codex" }, mode: "Plan" } },
    ]);
    expect(of("board.options")).toMatchObject([{ agent: { id: "claude" } }]);
    expect(of("board.start_task")).toEqual([
      { threadId: "t18" },
      { threadId: "t17" },
    ]);
    const asked = { taskId: "k12", taskNumber: 12, unmergedCommits: [] };
    expect(of("board.finish_task")).toMatchObject([
      { needsConfirmation: asked },
      {},
    ]);
    expect(answers).toHaveLength(24);
    expect(read(hostMessages).boards).toEqual([{ type: "changed" }]);
    // What a computer leaves out.
    expect(
      readResult("board.summaries", { boards: [{ projectId: "p" }] }),
    ).toMatchObject({ boards: [{ todo: 0, inProgress: 0 }] });
  });

  it("reads what changed in a checkout, and the comments on it", () => {
    const answers = hostMessages.flatMap((m) =>
      m.type === "response" && m.id?.startsWith("v")
        ? [[METHODS[m.id], readResult(METHODS[m.id], m.result)] as const]
        : [],
    );
    const of = <M extends RemoteMethod>(method: M) =>
      answers.flatMap(([m, answer]) =>
        m === method ? [answer as RemoteMethods[M]["result"]] : [],
      );
    const [first, second, branch, none] = of("review.files");
    expect(first.after).toBe(first.files.at(-1)?.path);
    const files = [...first.files, ...second.files].map((f) => readDiffFile(f));
    expect(files).toMatchObject([
      { change: "modified", staging: "partly", origPath: null, hunks: [] },
      { change: "renamed", origPath: "src/session.ts", isBinary: false },
      { change: "untracked", isBinary: true, isTooLarge: false },
      { change: "added", isTooLarge: true },
    ]);
    expect(branch.base).toBe("origin/main");
    expect(branch.files.map((f) => readDiffFile(f).staging)).toEqual([
      null,
      null,
    ]);
    expect(none).toEqual({ files: [], isNotARepository: true });

    // Two pages of one hunk.
    const pages = of("review.file");
    const [hunk, ...more] = pages
      .map((page) => page.hunks)
      .reduce(joinHunks, []);
    expect(more).toEqual([]);
    expect(hunk.text.split("\n")).toHaveLength(6);

    const comments = of("review.comments")
      .flatMap((page) => page.comments)
      .map(readComment);
    expect(comments).toMatchObject([
      { startLine: 10, anchor: { startLine: 14, outdated: false } },
      { isRemoved: true },
      { path: "/etc/hosts", anchor: { outdated: true } },
    ]);
    expect(answers).toHaveLength(14);
    expect(read(hostMessages).reviews).toEqual([{ type: "comments_changed" }]);
    // What a computer leaves out.
    expect(readResult("review.files", {})).toEqual({ files: [] });
    expect(readResult("review.comments", {})).toEqual({ comments: [] });
  });

  it("has the computer's preferences both ways", () => {
    const answer = (id: string) => {
      const m = hostMessages.find((m) => m.type === "response" && m.id === id);
      return readPreferences(readResult("preferences.set", m?.result));
    };
    expect(answer("p2")).toEqual({
      sideThreadDefaultBackend: "",
      sideThreadDefaultModel: "",
      sideThreadDefaultEffort: "",
      sideThreadDefaultAgentMode: "",
      sideThreadDefaultPermission: "ask-first",
      projectThreadDefaultBackend: "acp-preset-claude-code",
      projectThreadDefaultModel: "",
      projectThreadDefaultEffort: "",
      projectThreadDefaultAgentMode: "",
      projectThreadDefaultPermission: "ask-first",
      taskThreadDefaultBackend: "acp-preset-claude-code",
      taskThreadDefaultModel: "opus",
      taskThreadDefaultEffort: "high",
      taskThreadDefaultAgentMode: "plan",
      taskThreadDefaultPermission: "auto-review",
      autoResumeOnLimit: false,
      ideCommand: "zed",
      watcherExclude: ["**/dist"],
      onboardingDone: true,
    });
    expect(
      writePreferences({
        taskThreadDefaultModel: "",
        taskThreadDefaultPermission: "full-access",
        autoResumeOnLimit: false,
      }),
    ).toEqual({
      taskThreads: { model: "", permission: "full_access" },
      autoResumeOnLimit: false,
    });
    const whole = answer("p2");
    const { result } = hostMessages.find((m) => m.id === "p2") as {
      result: RemotePreferences;
    };
    // What phones are told is only to show.
    const { sends, ...own } = result;
    expect(sends?.finished).toBe(true);
    expect(writePreferences(whole)).toEqual(own);
  });

  it("reads a draft, and names whose it is", () => {
    const m = hostMessages.find((m) => m.id === "dr1");
    const { draft } = readResult("drafts.get", m?.result);
    expect(draft && readDraft(draft)).toMatchObject({
      text: "Also check the ",
      attachments: [{ id: "a1", kind: "image" }],
      updatedAt: 1790000000000,
    });
    expect(readDraft({ text: "", updatedAt: 1 }).attachments).toEqual([]);
    expect(read(hostMessages).drafts).toEqual([
      { type: "changed", updatedAt: 1790000000000 },
    ]);
    const places = [
      { threadId: "t1" },
      { projectId: "p1" },
      { projectId: null },
    ].map((of) => [draftPlace(of as never), draftsTopic(of as never)]);
    expect(places).toEqual([
      [{ threadId: "t1" }, "drafts:thread:t1"],
      [{ projectId: "p1" }, "drafts:project:p1"],
      [{}, "drafts:no_project"],
    ]);
    expect(featureOf("drafts:thread:t1")).toBe("drafts");
  });

  it("has who works on a task both ways", () => {
    const agent = {
      agent: "claude",
      model: "opus",
      effort: "high",
      mode: "plan",
      permission: "full_access",
    } as const;
    expect(readTaskAgent(agent).permissionMode).toBe("full-access");
    expect(writeTaskAgent(readTaskAgent(agent))).toEqual(agent);
    expect(writeTaskAgent(readTaskAgent({}))).toEqual({});
    const newer = readTaskAgent({ permission: "dance_first" as never });
    expect(newer.permissionMode).toBeNull();
  });

  it("reads what each agent has used", () => {
    const answer = hostMessages.find(
      (m) => m.type === "response" && m.id === "u1",
    );
    const { agents } = readResult("usage.quota", answer?.result);
    expect(agents.map(readQuota)).toMatchObject([
      {
        agentId: "claude",
        receivedAt: agents[0].asOf * 1000,
        pools: [
          {
            poolId: "plan",
            meters: [
              {
                meterId: "five_hour",
                status: "exceeded",
                primary: true,
                resetsAt: expect.stringMatching(/^\d{4}-.*Z$/),
              },
              { meterId: "seven_day", usedPercent: 41.5, primary: false },
            ],
          },
          { poolId: "extra", meters: [{ used: 12.4, limit: 50, unit: "USD" }] },
        ],
      },
      { agentId: "copilot", pools: [] },
    ]);
    // What a computer leaves out.
    const agent = { id: "a", name: "A" };
    const pools = [{ id: "plan" }];
    expect(
      readResult("usage.quota", { agents: [{ agent, asOf: 1, pools }] }),
    ).toEqual({
      agents: [{ agent, asOf: 1, pools: [{ id: "plan", meters: [] }] }],
    });
    expect(readResult("usage.quota", {})).toEqual({ agents: [] });
  });

  it("doesn't name a permission level it doesn't know", () => {
    const newer = newerMessages.find((m) => m.id === "c1");
    const options = readResult("compose.options", newer?.result);
    expect(options).toMatchObject({ agent: { id: "codex" } });
    expect(options.permission).toBeUndefined();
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
