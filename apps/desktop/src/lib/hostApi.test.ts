import { THREAD_EVENT_TYPES } from "@ai-leash/core/transcript";
import { beforeEach, expect, it, vi } from "vitest";

const handlers = new Map<string, (e: { payload: unknown }) => void>();
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (event: string, handler: (e: { payload: unknown }) => void) => {
    handlers.set(event, handler);
    return () => handlers.delete(event);
  },
}));
const invoke = vi.fn(async (_command: string, _args?: unknown) => null);
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const { host } = await import("./hostApi");

beforeEach(() => {
  handlers.clear();
  invoke.mockReset();
  invoke.mockResolvedValue(null);
});

it("reads threads with the backend's commands", async () => {
  const { threads } = host;
  await threads.list();
  await threads.listProjects();
  await threads.get("a");
  await threads.loadHistory("a");
  await threads.getContextUsage("a");
  await threads.getRateLimitResume("a");
  expect(invoke.mock.calls.map(([command]) => command)).toEqual([
    "list_threads",
    "list_projects",
    "get_thread",
    "load_thread_history",
    "get_context_usage",
    "get_rate_limit_resume",
  ]);
  expect(invoke.mock.calls.slice(2).map(([, args]) => args)).toEqual(
    Array(4).fill({ threadId: "a" }),
  );
});

it("hears each of a thread's events until closed", async () => {
  const onEvent = vi.fn();
  const subscription = host.threads.subscribe("a", { onEvent });
  await subscription.ready;
  expect([...handlers.keys()]).toEqual(
    THREAD_EVENT_TYPES.map((type) => `thread://a/${type}`),
  );
  handlers.get("thread://a/chunk")?.({ payload: "Hello" });
  expect(onEvent).toHaveBeenCalledWith({ type: "chunk", payload: "Hello" });
  subscription.close();
  await Promise.resolve();
  expect(handlers.size).toBe(0);
});

it("listens only to the types asked for", async () => {
  const types = ["chunk", "tool_call"] as const;
  await host.threads.subscribe("a", { types, onEvent: vi.fn() }).ready;
  expect([...handlers.keys()]).toEqual([
    "thread://a/chunk",
    "thread://a/tool_call",
  ]);
});

it("starts over when a phone cleared or compacted the thread", async () => {
  const onReplaced = vi.fn();
  const types = ["done"] as const;
  const listener = { types, onEvent: vi.fn(), onReplaced };
  await host.threads.subscribe("a", listener).ready;
  handlers.get("thread://a/replaced")?.({ payload: null });
  expect(onReplaced).toHaveBeenCalledTimes(1);
});

const agent = {
  backendId: "claude",
  model: "opus",
  effort: "high",
  agentMode: null,
};

it("writes in threads with the backend's commands", async () => {
  const { compose } = host;
  const message = { threadId: "a", text: "Hi", attachments: ["f"], agent };
  const item = { threadId: "a", id: 7 };
  await compose.send(message);
  await compose.queue(message);
  await compose.stop("a");
  await compose.retry("a", agent);
  await compose.runCommand("a", "git status");
  await compose.clear("a");
  await compose.compact("a", agent);
  await compose.listQueue("a");
  await compose.editQueued(item, "Hello");
  await compose.removeQueued(item);
  await compose.moveQueued(item, 0);
  await compose.sendQueuedNow(item);
  await compose.searchFiles("log", { threadId: "a", checkoutPath: "/code" });
  await compose.listMentionThreads("a");
  await compose.discardAttachment("f");
  expect(invoke.mock.calls.map(([command]) => command)).toEqual([
    "send_prompt",
    "queue_message",
    "cancel_prompt",
    "retry_last",
    "run_shell_command",
    "clear_thread",
    "compact_thread",
    "list_queued_messages",
    "edit_queued_message",
    "remove_queued_message",
    "move_queued_message",
    "send_queued_message_now",
    "search_mentions",
    "list_mention_threads",
    "discard_attachment",
  ]);
  expect(invoke.mock.calls[0][1]).toMatchObject({
    threadId: "a",
    backendId: "claude",
    model: "opus",
    effort: "high",
    attachments: ["f"],
  });
  await expect(compose.send({ ...message, agent: null })).rejects.toThrow(
    "Pick an agent first.",
  );
});

it("starts a thread where it's to work, then sends its message", async () => {
  const thread = {
    threadId: "a",
    projectRoot: "/code",
    worktreePath: null,
    newWorktree: { branch: "fix", base: "main" },
    picks: { agent: "claude", permission: "auto_review" as const },
    text: "Hi",
    attachments: [],
  };
  invoke.mockImplementation(async (command) =>
    command === "create_git_worktree" ? ("/code.worktrees/fix" as never) : null,
  );
  await host.newThread.start(thread);
  await host.newThread.start({
    ...thread,
    newWorktree: undefined,
    command: "git status",
  });
  expect(invoke.mock.calls.map(([command]) => command)).toEqual([
    "create_git_worktree",
    "set_thread_backend",
    "set_permission_mode",
    "set_thread_root",
    "send_prompt",
    "set_thread_backend",
    "set_permission_mode",
    "set_thread_root",
    "run_shell_command",
  ]);
  expect(invoke.mock.calls[2][1]).toMatchObject({ level: "auto-review" });
  expect(invoke.mock.calls[3][1]).toMatchObject({ cwd: "/code.worktrees/fix" });
  expect(invoke.mock.calls[7][1]).toMatchObject({ cwd: "/code" });
  const starting = host.newThread.start({ ...thread, picks: {} });
  await expect(starting).rejects.toThrow("Pick an agent first.");
});

it("says where a new thread can work", async () => {
  const answers: Record<string, unknown> = {
    git_status: { files: [{}, {}] },
    list_git_worktrees: [
      { path: "/code", branch: "main", isPrimary: true },
      { path: "/code.worktrees/fix", branch: "fix", isPrimary: false },
    ],
    list_git_branches: [{ name: "main", isCurrent: true }],
  };
  invoke.mockImplementation(async (command) => answers[command] as never);
  expect(await host.newThread.listCheckouts("/code")).toMatchObject({
    branch: "main",
    changedFiles: 2,
    worktrees: [{ path: "/code.worktrees/fix" }],
    branches: ["main"],
  });
  answers.git_status = null;
  expect(await host.newThread.listCheckouts("/code")).toBeNull();
});

it("does things to threads with the backend's commands", async () => {
  const { threadActions } = host;
  await threadActions.rename("a", "Mine");
  await threadActions.delete("a");
  await threadActions.openSideThread("a", "b");
  await threadActions.deleteSubAgent("c");
  await threadActions.stopTerminal("ab12");
  expect(invoke.mock.calls).toEqual([
    ["set_thread_title", { threadId: "a", title: "Mine" }],
    ["delete_thread", { threadId: "a" }],
    ["open_side_thread", { mainThreadId: "a", sideThreadId: "b" }],
    ["delete_sub_agent", { subThreadId: "c" }],
    ["stop_bg_terminal", { id: "ab12" }],
  ]);

  const task = { id: "k", number: 12 };
  const changes = { uncommitted: ["?? a"], unmergedCommits: [] };
  const asks = { outcome: "needsConfirmation", task, changes };
  invoke.mockResolvedValueOnce(asks as never);
  expect(await threadActions.setDone("a", true)).toEqual({ task, changes });
  invoke.mockResolvedValueOnce({ outcome: "done", task: null } as never);
  expect(await threadActions.setDone("a", true, "k")).toBeNull();
  expect(invoke).toHaveBeenLastCalledWith("set_thread_done", {
    threadId: "a",
    done: true,
    confirmedTaskId: "k",
  });
});

it("deals with usage limits with the backend's commands", async () => {
  const { usage } = host;
  await usage.listQuotas();
  await usage.resumeAtReset("a");
  await usage.resumeNow("a");
  await usage.dismissLimit("a");
  await usage.forgetLimit("c");
  expect(invoke.mock.calls).toEqual([
    ["get_quota_snapshots"],
    ["arm_rate_limit_resume", { threadId: "a" }],
    ["resume_rate_limit_now", { threadId: "a" }],
    ["dismiss_rate_limit_resume", { threadId: "a" }],
    ["clear_rate_limit", { threadId: "c" }],
  ]);
});

it("has a board with the backend's commands", async () => {
  const { board } = host;
  await board.get("/code");
  await board.startTask("k", { backendId: "claude", model: "opus" });
  await board.moveTask("k", "review", null);
  const options = {
    backendId: "claude",
    model: "opus",
    effort: null,
    agentMode: null,
    permissionLevel: undefined,
  };
  expect(invoke.mock.calls).toEqual([
    ["get_board", { projectRoot: "/code", includeOlderDone: false }],
    ["start_task", { taskId: "k", options }],
    ["move_task", { taskId: "k", status: "review", beforeTaskId: null }],
  ]);

  const changes = { uncommitted: ["?? a"], unmergedCommits: [] };
  const asks = { outcome: "needsConfirmation", changes };
  invoke.mockResolvedValueOnce(asks as never);
  expect(await board.finishTask("k", { beforeId: "j" })).toEqual(changes);
  invoke.mockResolvedValueOnce({ outcome: "done", task: {} } as never);
  expect(await board.finishTask("k", { isConfirmed: true })).toBeNull();
  expect(invoke).toHaveBeenLastCalledWith("finish_task", {
    taskId: "k",
    beforeTaskId: null,
    force: true,
  });
});

it("hears only its own project's board", async () => {
  const onChange = vi.fn();
  await host.board.subscribe("/code", onChange).ready;
  const say = (projectRoot: string) =>
    handlers.get("board://changed")?.({ payload: { projectRoot } });
  say("/blog");
  expect(onChange).not.toHaveBeenCalled();
  say("/code");
  expect(onChange).toHaveBeenCalledOnce();
});

it("has a checkout's diff and its comments with the backend's commands", async () => {
  const { review } = host;
  const checkout = { threadId: "a", projectRoot: "/r", checkoutPath: "/r" };
  const comment = {
    id: "c",
    path: "/r/a.ts",
    startLine: 1,
    endLine: 1,
    snippet: "",
    body: "Why?",
    createdAt: 0,
  };
  await review.getDiff(checkout, "branch");
  await review.listComments("a");
  await review.addComment("a", comment);
  await review.editComment("a", "c", "How?");
  await review.deleteComments("a", ["c"]);
  expect(invoke.mock.calls.map(([command]) => command)).toEqual([
    "git_diff",
    "list_review_comments",
    "add_review_comment",
    "edit_review_comment",
    "delete_review_comments",
  ]);
  expect(await review.getDiff({ ...checkout, checkoutPath: null }, "branch"))
    // Nothing to ask about.
    .toBeNull();
  expect(invoke).toHaveBeenCalledTimes(5);
});

it("hears only its own thread's comments", async () => {
  const onChange = vi.fn();
  await host.review.subscribeComments("a", onChange).ready;
  const tell = handlers.get("review://changed");
  tell?.({ payload: { threadId: "b" } });
  expect(onChange).not.toHaveBeenCalled();
  tell?.({ payload: { threadId: "a" } });
  expect(onChange).toHaveBeenCalledOnce();
});

it("has a checkout's files with the backend's commands", async () => {
  const { files } = host;
  const checkout = { threadId: "a", projectRoot: null, checkoutPath: "/r" };
  const nowhere = { ...checkout, checkoutPath: null };
  await files.listFolder(checkout, null);
  await files.listFolder(checkout, "src");
  await files.search(checkout, "log");
  await files.getChanges(checkout);
  expect(invoke.mock.calls.map(([command]) => command)).toEqual([
    "list_dir",
    "list_dir",
    "search_files",
    "git_status",
  ]);
  expect(await files.listFolder(nowhere, null)).toEqual([]);
  expect(await files.getChanges(nowhere)).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(4);

  invoke.mockResolvedValueOnce("one\ntwo" as never);
  expect(await files.readText(checkout, "a.txt")).toMatchObject({
    text: "one\ntwo",
    pageCount: 1,
    lineCount: 2,
    isBinary: false,
  });
  invoke.mockRejectedValueOnce("No such file");
  await expect(files.readText(checkout, "b.txt")).rejects.toBe("No such file");
});

it("has branches by the checkout, and worktrees by the project", async () => {
  const { git } = host;
  const checkout = { threadId: null, projectRoot: "/r", checkoutPath: "/w" };
  await git.listBranches(checkout);
  await git.listWorktrees(checkout);
  await git.switchBranch(checkout, "fix", null);
  await git.createWorktree(checkout, "new", "main");
  await git.deleteWorktree(checkout, "/r.worktrees/new", true);
  await git.deleteBranch(checkout, "new", false);
  expect(invoke.mock.calls).toEqual([
    ["list_git_branches", { rootPath: "/w" }],
    ["list_git_worktrees", { rootPath: "/r" }],
    [
      "checkout_git_branch",
      { worktreePath: "/w", branch: "fix", baseBranch: null },
    ],
    [
      "create_git_worktree",
      { rootPath: "/r", branch: "new", baseBranch: "main" },
    ],
    [
      "delete_git_worktree",
      { rootPath: "/r", worktreePath: "/r.worktrees/new", force: true },
    ],
    ["delete_git_branch", { rootPath: "/w", branch: "new", force: false }],
  ]);
});

it("stages a file's bytes under its name", async () => {
  const bytes = new Uint8Array([1, 2]);
  await host.compose.attach({
    name: "a b.png",
    size: 2,
    read: async () => bytes,
  });
  expect(invoke).toHaveBeenCalledWith("stage_attachment_bytes", bytes, {
    headers: { "x-attachment-name": "a%20b.png" },
  });
});

it("hears only its own thread's queue", async () => {
  const onQueue = vi.fn();
  await host.compose.subscribeQueue("a", onQueue).ready;
  const say = (threadId: string) =>
    handlers.get("thread://queue")?.({ payload: { threadId, messages: [] } });
  say("b");
  expect(onQueue).not.toHaveBeenCalled();
  say("a");
  expect(onQueue).toHaveBeenCalledWith([]);
});

it("keeps the computer's preferences and the drafts with the backend", async () => {
  await host.preferences.get();
  await host.preferences.set({ ideCommand: "code" });
  await host.drafts.get({ projectId: null });
  const draft = { text: "Fix", attachments: [], updatedAt: 2 };
  await host.drafts.set({ threadId: "a" }, draft);
  expect(invoke.mock.calls).toEqual([
    ["get_host_preferences"],
    ["set_host_preferences", { patch: { ideCommand: "code" } }],
    ["get_draft", { projectId: null }],
    ["set_draft", { threadId: "a", ...draft }],
  ]);
});

it("hears only its own draft", async () => {
  const onThread = vi.fn();
  const onLoose = vi.fn();
  const say = (threadId: string | null, projectId: string | null) =>
    handlers.get("drafts://changed")?.({
      payload: { threadId, projectId, updatedAt: 3 },
    });
  await host.drafts.subscribe({ threadId: "a" }, onThread, vi.fn()).ready;
  say("b", null);
  say(null, null);
  expect(onThread).not.toHaveBeenCalled();
  say("a", null);
  expect(onThread).toHaveBeenCalledWith(3);
  await host.drafts.subscribe({ projectId: null }, onLoose, vi.fn()).ready;
  say("a", null);
  say(null, "p");
  expect(onLoose).not.toHaveBeenCalled();
  say(null, null);
  expect(onLoose).toHaveBeenCalledWith(3);
});
