import type {
  AgentPick,
  FileText,
  HostApi,
  HostCheckout,
  QueueItem,
} from "@ai-leash/core/host";
import {
  THREAD_EVENT_TYPES,
  type ThreadEvent,
} from "@ai-leash/core/transcript";
import { isBinaryFileError } from "@ai-leash/core/workspace";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { api } from "./tauriApi";

const subscription = (unlistens: Promise<UnlistenFn>[]) => ({
  ready: Promise.all(unlistens).then(() => {}),
  close: () => {
    for (const unlisten of unlistens) unlisten.then((f) => f());
  },
});

// The backend's commands take the pick with each call: the thread's own row can
// be behind the picker, or say nothing yet.
function need(agent: AgentPick | null): AgentPick {
  if (!agent) throw new Error("Pick an agent first.");
  return agent;
}

const PERMISSION_LEVELS = {
  ask_first: "ask-first",
  auto_review: "auto-review",
  full_access: "full-access",
} as const;

/** The checkout in that folder, for the calls that go by it. */
export const onDisk = (checkoutPath: string | null): HostCheckout => ({
  threadId: null,
  projectRoot: null,
  checkoutPath,
});

function folder(path: string | null): string {
  if (path === null) throw new Error("There's no checkout to look at.");
  return path;
}

const wholeFile = (path: string, text: string | null): FileText => ({
  path,
  text: text ?? "",
  page: 0,
  pageCount: 1,
  firstLine: 1,
  lineCount: text?.split("\n").length ?? 0,
  isCut: false,
  isBinary: text === null,
});

// The desktop's `HostApi`: this app's own backend, over Tauri. What the phone
// can do too is called through here (or handed to `@ai-leash/client`), so
// both apps share the code around it; `api` has the commands themselves and
// everything only the desktop does.
export const host: HostApi = {
  threads: {
    list: () => api.listThreads(),
    listProjects: () => api.listProjects(),
    get: (threadId) => api.getThread(threadId),
    loadHistory: async (threadId) => ({
      messages: await api.loadThreadHistory(threadId),
    }),
    getContextUsage: (threadId) => api.getContextUsage(threadId),
    getRateLimitResume: (threadId) => api.getRateLimitResume(threadId),
    // One Tauri listener per type: each is an event of its own.
    subscribe: (
      threadId,
      { types = THREAD_EVENT_TYPES, onEvent, onReplaced },
    ) =>
      subscription([
        ...types.map((type) =>
          listen<unknown>(`thread://${threadId}/${type}`, (e) =>
            onEvent({ type, payload: e.payload } as ThreadEvent),
          ),
        ),
        ...(onReplaced
          ? [listen(`thread://${threadId}/replaced`, () => onReplaced())]
          : []),
      ]),
  },
  compose: {
    send: async ({ threadId, text, attachments, agent }) => {
      const { backendId, model, effort, agentMode } = need(agent);
      await api.sendPrompt(
        threadId,
        backendId,
        model,
        effort,
        agentMode,
        text,
        [...attachments],
      );
    },
    queue: async ({ threadId, text, attachments, agent }) => {
      const { backendId, model, effort, agentMode } = need(agent);
      await api.queueMessage(
        threadId,
        text,
        [...attachments],
        backendId,
        model,
        effort,
        agentMode,
      );
    },
    stop: (threadId) => api.cancelPrompt(threadId),
    retry: async (threadId, agent) => {
      const { backendId, model, effort } = need(agent);
      await api.retryLast(threadId, backendId, model, effort);
    },
    newSession: async (threadId, agent) => {
      await api.warmThread(threadId, need(agent).backendId);
    },
    seesImages: async (_threadId, agent) => {
      const { backendId, model } = need(agent);
      return model ? api.modelSupportsVision(backendId, model) : null;
    },
    runCommand: async (threadId, command) => {
      await api.runShellCommand(threadId, command);
    },
    clear: (threadId) => api.clearThread(threadId),
    compact: async (threadId, agent) => {
      const { backendId, model } = need(agent);
      return api.compactThread(threadId, backendId, model);
    },
    listQueue: (threadId) => api.listQueuedMessages(threadId),
    editQueued: ({ id }, text) => api.editQueuedMessage(id, text),
    removeQueued: ({ id }) => api.removeQueuedMessage(id),
    moveQueued: ({ id }, index) => api.moveQueuedMessage(id, index),
    sendQueuedNow: ({ id }) => api.sendQueuedMessageNow(id),
    // One event for every thread's queue.
    subscribeQueue: (threadId, onQueue) =>
      subscription([
        listen<{ threadId: string; messages: QueueItem[] }>(
          "thread://queue",
          ({ payload }) => {
            if (payload.threadId === threadId) onQueue(payload.messages);
          },
        ),
      ]),
    searchFiles: async (query, { checkoutPath }) =>
      checkoutPath ? api.searchMentions(checkoutPath, query) : [],
    listMentionThreads: (threadId) => api.listMentionThreads(threadId),
    attach: async (file) =>
      api.stageAttachmentBytes(file.name, await file.read(0, file.size)),
    discardAttachment: (id) => api.discardAttachment(id),
  },
  newThread: {
    listCheckouts: async (projectRoot) => {
      const status = await api.gitStatus(projectRoot);
      if (!status) return null;
      const [worktrees, branches] = await Promise.all([
        api.listGitWorktrees(projectRoot),
        api.listGitBranches(projectRoot),
      ]);
      return {
        branch: branches.find((b) => b.isCurrent)?.name ?? null,
        changedFiles: status.files.length,
        worktrees: worktrees.filter((w) => !w.isPrimary),
        branches: branches.map((b) => b.name),
      };
    },
    getStartingContext: ({ projectRoot, worktreePath }) =>
      api.getStartingContext(worktreePath ?? projectRoot),
    searchFiles: async (query, { projectRoot, worktreePath }) =>
      api.searchMentions(
        worktreePath ?? projectRoot ?? (await api.getThreadsRoot()),
        query,
      ),
    listMentionThreads: async (projectRoot) =>
      (await api.listThreads()).filter((t) => t.projectRoot === projectRoot),
    start: async (thread) => {
      const { threadId, projectRoot, newWorktree, picks, command } = thread;
      const { agent, model = null, effort = null, mode = null } = picks;
      if (!agent) throw new Error("Pick an agent first.");
      const worktreePath =
        projectRoot !== null && newWorktree
          ? await api.createGitWorktree(
              projectRoot,
              newWorktree.branch,
              newWorktree.base ?? null,
            )
          : thread.worktreePath;
      const cwd = worktreePath ?? projectRoot ?? (await api.getThreadsRoot());
      await api.setThreadBackend(
        threadId,
        projectRoot,
        agent,
        model,
        effort,
        mode,
      );
      if (picks.permission) {
        const level = PERMISSION_LEVELS[picks.permission];
        await api.setPermissionMode(threadId, projectRoot, level, true);
      }
      await api.setThreadRoot(threadId, projectRoot, cwd);
      if (command) return host.compose.runCommand(threadId, command);
      const { text, attachments } = thread;
      await host.compose.send({
        threadId,
        text,
        attachments,
        agent: {
          backendId: agent,
          model: model ?? "",
          effort,
          agentMode: mode,
        },
      });
    },
  },
  threadActions: {
    rename: (threadId, title) => api.setThreadTitle(threadId, title),
    setDone: async (threadId, isDone, confirmedTaskId) => {
      const result = await api.setThreadDone(threadId, isDone, confirmedTaskId);
      if (result.outcome === "done") return null;
      return { task: result.task, changes: result.changes };
    },
    delete: (threadId) => api.deleteThread(threadId),
    openSideThread: async (threadId, sideThreadId) => {
      await api.openSideThread(threadId, sideThreadId);
    },
    deleteSubAgent: (subAgentId) => api.deleteSubAgent(subAgentId),
    stopTerminal: (terminalId) => api.stopBgTerminal(terminalId),
  },
  usage: {
    listQuotas: () => api.getQuotaSnapshots(),
    resumeAtReset: (threadId) => api.armRateLimitResume(threadId),
    resumeNow: (threadId) => api.resumeRateLimitNow(threadId),
    dismissLimit: (threadId) => api.dismissRateLimitResume(threadId),
    forgetLimit: (subAgentId) => api.clearRateLimit(subAgentId),
  },
  board: {
    get: (projectRoot, { includeOlderDone = false } = {}) =>
      api.getBoard(projectRoot, includeOlderDone),
    listSummaries: () => api.listBoardSummaries(),
    openProjectThread: (projectRoot) => api.openProjectThread(projectRoot),
    createTask: (projectRoot, task) => api.createTask(projectRoot, task),
    updateTask: async (taskId, patch) => {
      await api.updateTask(taskId, patch);
    },
    moveTask: async (taskId, status, beforeId) => {
      await api.moveTask(taskId, status, beforeId);
    },
    deleteTask: (taskId) => api.deleteTask(taskId),
    startTask: (taskId, agent) =>
      api.startTask(taskId, {
        backendId: agent?.backendId ?? undefined,
        model: agent?.model ?? undefined,
        effort: agent?.effort ?? null,
        agentMode: agent?.agentMode ?? null,
        permissionLevel: agent?.permissionMode ?? undefined,
      }),
    finishTask: async (
      taskId,
      { isConfirmed = false, beforeId = null } = {},
    ) => {
      const result = await api.finishTask(taskId, beforeId, isConfirmed);
      return result.outcome === "done" ? null : result.changes;
    },
    createEpic: (projectRoot, epic) => api.createEpic(projectRoot, epic),
    updateEpic: async (epicId, patch) => {
      await api.updateEpic(epicId, patch);
    },
    deleteEpic: (epicId) => api.deleteEpic(epicId),
    // The window removes one with `projectSlice.removeProject`, which forgets
    // what it had open of it too.
    removeProject: async (projectRoot) => {
      const own = (await api.listThreads()).filter(
        (t) => t.projectRoot === projectRoot,
      );
      await Promise.all(own.map((t) => api.deleteThread(t.id)));
      await api.removeProject(projectRoot);
    },
    // One event for every project's board.
    subscribe: (projectRoot, onChange) =>
      subscription([
        listen<{ projectRoot: string }>("board://changed", ({ payload }) => {
          if (payload.projectRoot === projectRoot) onChange();
        }),
      ]),
  },
  review: {
    getDiff: async ({ checkoutPath }, source) =>
      checkoutPath ? api.gitDiff(checkoutPath, { kind: source }) : null,
    getFileDiff: async (checkout, source, { path }) => {
      const diff = await host.review.getDiff(checkout, source);
      return diff?.files.find((f) => f.path === path) ?? null;
    },
    listComments: (threadId) => api.listReviewComments(threadId),
    addComment: (threadId, comment) => api.addReviewComment(threadId, comment),
    editComment: (threadId, id, body) =>
      api.editReviewComment(threadId, id, body),
    deleteComments: (threadId, ids) => api.deleteReviewComments(threadId, ids),
    // One event for every thread's comments.
    subscribeComments: (threadId, onChange) =>
      subscription([
        listen<{ threadId: string }>("review://changed", ({ payload }) => {
          if (payload.threadId === threadId) onChange();
        }),
      ]),
  },
  files: {
    listFolder: async ({ checkoutPath }, path) =>
      checkoutPath ? api.listDir(checkoutPath, path ?? undefined) : [],
    search: async ({ checkoutPath }, query) =>
      checkoutPath ? api.searchFiles(checkoutPath, query) : [],
    getChanges: async ({ checkoutPath }) =>
      checkoutPath ? api.gitStatus(checkoutPath) : null,
    // By the thread, or else the checkout on screen.
    readText: ({ threadId }, path) =>
      api.readFileText(threadId, path).then(
        (text) => wholeFile(path, text),
        (e) => {
          if (isBinaryFileError(e)) return wholeFile(path, null);
          throw e;
        },
      ),
    readBytes: async ({ threadId }, path) =>
      new Uint8Array(await api.readFileBytes(threadId, path)),
  },
  // What's checked out is the checkout's, and worktrees are the project's.
  git: {
    listBranches: async ({ checkoutPath }) =>
      api.listGitBranches(folder(checkoutPath)),
    listWorktrees: async ({ projectRoot }) =>
      api.listGitWorktrees(folder(projectRoot)),
    switchBranch: async ({ checkoutPath }, branch, base) =>
      api.checkoutGitBranch(folder(checkoutPath), branch, base),
    createWorktree: async ({ projectRoot }, branch, base) =>
      api.createGitWorktree(folder(projectRoot), branch, base),
    deleteWorktree: async ({ projectRoot }, path, isForced) =>
      api.deleteGitWorktree(folder(projectRoot), path, isForced),
    deleteBranch: async ({ checkoutPath }, branch, isForced) =>
      api.deleteGitBranch(folder(checkoutPath), branch, isForced),
  },
  preferences: {
    get: () => api.getHostPreferences(),
    set: (patch) => api.setHostPreferences(patch),
  },
  drafts: {
    get: (of) => api.getDraft(of),
    set: (of, draft) => api.setDraft(of, draft),
    // One event for every draft.
    subscribe: (of, onChange) =>
      subscription([
        listen<{
          threadId: string | null;
          projectId: string | null;
          updatedAt: number;
        }>("drafts://changed", ({ payload }) => {
          const isOf =
            "threadId" in of
              ? payload.threadId === of.threadId
              : payload.threadId === null && payload.projectId === of.projectId;
          if (isOf) onChange(payload.updatedAt);
        }),
      ]),
  },
};
