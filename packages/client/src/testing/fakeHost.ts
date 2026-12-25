import { placeTask } from "@ai-leash/core/board";
import type {
  BoardApi,
  ComposeApi,
  DraftOf,
  FileText,
  HostApi,
  HostComment,
  HostDiff,
  HostWorktree,
  LosesWork,
  NewThread,
  OutgoingMessage,
  ProjectBoard,
  ProjectCheckouts,
  QueueItem,
  SavedDraft,
  ThreadListener,
  ThreadsApi,
} from "@ai-leash/core/host";
import type { ThreadEvent } from "@ai-leash/core/transcript";
import type {
  Attachment,
  ContextUsagePayload,
  DirEntryInfo,
  Epic,
  GitBranch,
  GitStatus,
  HostPreferences,
  PersistedMessage,
  ProjectSummary,
  QuotaSnapshot,
  RateLimitResume,
  Task,
  ThreadSummary,
} from "@ai-leash/core/types";

/** What a fake host has: change it at any time, the next call reads it. */
export interface FakeHostData {
  threads: ThreadSummary[];
  projects: ProjectSummary[];
  /** By thread id. */
  history: Record<string, PersistedMessage[]>;
  usage: Record<string, ContextUsagePayload>;
  rateLimits: Record<string, RateLimitResume>;
  quotas: QuotaSnapshot[];
  /** Messages in a page of `history`; all of them when left out. */
  pageSize?: number;
  /** By thread id. `setQueue` changes one and says so. */
  queues: Record<string, QueueItem[]>;
  /** What `compose` was asked for, in order. */
  sent: OutgoingMessage[];
  /** By project root; one without git has none. */
  checkouts: Record<string, ProjectCheckouts>;
  /** What `newThread` started, in order. */
  started: NewThread[];
  /** By thread id: what finishing it would lose, until it's confirmed. */
  losesWork: Record<string, LosesWork>;
  /** By project root. Finishing a task whose thread is in `losesWork` asks
   * first. */
  boards: Record<string, ProjectBoard>;
  /** By source; one that's missing isn't in a git repository. */
  diffs: Partial<Record<"uncommitted" | "branch", HostDiff>>;
  /** Review comments, by thread id. */
  comments: Record<string, HostComment[]>;
  /** A checkout's files, by path: text, or bytes for one that isn't. Every
   * checkout has the same. */
  files: Record<string, string | Uint8Array>;
  /** What git says of them; null without git. */
  changes: GitStatus | null;
  /** The main checkout's, the checked out one among them; null without git. */
  branches: GitBranch[] | null;
  /** Besides the main checkout. */
  worktrees: HostWorktree[];
  /** The host's own; only those that are set. */
  preferences: Partial<HostPreferences>;
  /** By `JSON.stringify` of whose they are (a `DraftOf`). */
  drafts: Record<string, SavedDraft>;
}

export interface FakeHost extends HostApi {
  data: FakeHostData;
  /** Sends an event to whoever listens to the thread. */
  emit: (threadId: string, event: ThreadEvent) => void;
  /** As after a lost connection: every listener may have missed something. */
  miss: () => void;
  /** As when the thread was cleared: its listeners start over. */
  replace: (threadId: string) => void;
  /** How many listen to a thread. */
  listeners: (threadId: string) => number;
  setQueue: (threadId: string, messages: QueueItem[]) => void;
}

const image = (name: string, size: number): Attachment => ({
  id: `file-${name}`,
  kind: "image",
  name,
  mime: "image/png",
  size,
  originalPath: null,
  storedPath: null,
  storedSize: 0,
  width: null,
  height: null,
  downscaled: false,
  truncated: false,
});

/** `text`: null for a file that isn't any. */
const wholeText = (path: string, text: string | null): FileText => ({
  path,
  text: text ?? "",
  page: 0,
  pageCount: 1,
  firstLine: 1,
  lineCount: text?.split("\n").length ?? 0,
  isCut: false,
  isBinary: text === null,
});

/** A host in memory. `overrides` replace its calls, to hold one back or make
 * it fail. */
export function createFakeHost(
  data: Partial<FakeHostData> = {},
  overrides: Partial<ThreadsApi> = {},
  composeOverrides: Partial<ComposeApi> = {},
  boardOverrides: Partial<BoardApi> = {},
): FakeHost {
  const all: FakeHostData = {
    threads: [],
    projects: [],
    history: {},
    usage: {},
    rateLimits: {},
    quotas: [],
    queues: {},
    sent: [],
    checkouts: {},
    started: [],
    losesWork: {},
    boards: {},
    diffs: {},
    comments: {},
    files: {},
    changes: null,
    branches: null,
    worktrees: [],
    preferences: {},
    drafts: {},
    ...data,
  };
  const listening = new Map<string, Set<ThreadListener>>();
  const queueListeners = new Map<
    string,
    Set<{
      onQueue: (messages: QueueItem[]) => void;
      onMissed: (() => void) | undefined;
    }>
  >();
  const emit = (id: string, event: ThreadEvent) => {
    for (const { types, onEvent } of listening.get(id) ?? []) {
      if (!types || types.includes(event.type)) onEvent(event);
    }
  };
  const fileAt = (path: string) => {
    const file = all.files[path];
    if (file === undefined) throw new Error("That isn't there any more.");
    return file;
  };
  const queueOf = (id: string) => all.queues[id] ?? [];
  const setQueue = (id: string, messages: QueueItem[]) => {
    all.queues[id] = messages;
    for (const { onQueue } of queueListeners.get(id) ?? []) onQueue(messages);
  };
  const without = (threadId: string, id: number) =>
    queueOf(threadId).filter((m) => m.id !== id);
  const change = (id: string, to: Partial<ThreadSummary>) => {
    all.threads = all.threads.map((t) => (t.id === id ? { ...t, ...to } : t));
  };
  const setLimit = (id: string, limit: RateLimitResume | null) => {
    if (limit) all.rateLimits[id] = limit;
    else delete all.rateLimits[id];
    emit(id, { type: "rate_limit", payload: limit });
  };
  const remove = async (id: string) => {
    all.threads = all.threads.filter((t) => t.id !== id);
  };
  const boardListeners = new Map<
    string,
    Set<{ onChange: () => void; onMissed: (() => void) | undefined }>
  >();
  const boardOf = (root: string): ProjectBoard =>
    all.boards[root] ?? {
      tasks: [],
      epics: [],
      doneCount: 0,
      parallelMainCheckoutTasks: false,
    };
  const changeBoard = (root: string, to: Partial<ProjectBoard>) => {
    all.boards[root] = { ...boardOf(root), ...to };
    for (const { onChange } of boardListeners.get(root) ?? []) onChange();
  };
  /** Of the board that has it. */
  const changeTasks = (id: string, next: (tasks: Task[]) => Task[]) => {
    for (const [root, { tasks }] of Object.entries(all.boards)) {
      if (tasks.some((t) => t.id === id)) {
        return changeBoard(root, { tasks: next(tasks) });
      }
    }
    throw new Error("That task is gone.");
  };
  const changeTask = (id: string, to: Partial<Task>) =>
    changeTasks(id, (tasks) =>
      tasks.map((t) => (t.id === id ? { ...t, ...to } : t)),
    );
  const changeEpics = (id: string, next: (epics: Epic[]) => Epic[]) => {
    for (const [root, { epics }] of Object.entries(all.boards)) {
      if (epics.some((e) => e.id === id)) {
        changeBoard(root, { epics: next(epics) });
      }
    }
  };
  const commentListeners = new Map<
    string,
    Set<{ onChange: () => void; onMissed: (() => void) | undefined }>
  >();
  const changeComments = (
    id: string,
    next: (comments: HostComment[]) => HostComment[],
  ) => {
    all.comments[id] = next(all.comments[id] ?? []);
    for (const { onChange } of commentListeners.get(id) ?? []) onChange();
  };
  const draftListeners = new Map<
    string,
    Set<{
      onChange: (updatedAt: number) => void;
      onMissed: (() => void) | undefined;
    }>
  >();
  const send = async (message: OutgoingMessage) => {
    all.sent.push(message);
  };
  return {
    data: all,
    threads: {
      list: async () => all.threads,
      listProjects: async () => all.projects,
      get: async (id) => all.threads.find((t) => t.id === id) ?? null,
      loadHistory: async (id, before = Number.POSITIVE_INFINITY) => {
        const { history, pageSize = Number.POSITIVE_INFINITY } = all;
        const older = (history[id] ?? []).filter((m) => m.id < before);
        const messages = older.slice(-pageSize);
        const hasMore = messages.length < older.length;
        return { messages, ...(hasMore ? { before: messages[0].id } : {}) };
      },
      getContextUsage: async (id) => all.usage[id] ?? null,
      getRateLimitResume: async (id) => all.rateLimits[id] ?? null,
      subscribe: (id, listener) => {
        const set = listening.get(id) ?? new Set();
        listening.set(id, set.add(listener));
        return {
          ready: Promise.resolve(),
          close: () => set.delete(listener),
        };
      },
      ...overrides,
    },
    compose: {
      send,
      queue: send,
      stop: async () => {},
      retry: async () => {},
      newSession: async () => {},
      seesImages: async () => null,
      runCommand: async () => {},
      clear: async () => {},
      compact: async () => null,
      listQueue: async (id) => queueOf(id),
      editQueued: async ({ threadId, id }, text) =>
        setQueue(
          threadId,
          queueOf(threadId).map((m) => (m.id === id ? { ...m, text } : m)),
        ),
      removeQueued: async ({ threadId, id }) =>
        setQueue(threadId, without(threadId, id)),
      moveQueued: async ({ threadId, id }, index) => {
        const item = queueOf(threadId).find((m) => m.id === id);
        if (!item) return;
        const rest = without(threadId, id);
        rest.splice(index, 0, item);
        setQueue(threadId, rest);
      },
      sendQueuedNow: async ({ threadId, id }) =>
        setQueue(threadId, without(threadId, id)),
      subscribeQueue: (id, onQueue, onMissed) => {
        const set = queueListeners.get(id) ?? new Set();
        const listener = { onQueue, onMissed };
        queueListeners.set(id, set.add(listener));
        return {
          ready: Promise.resolve(),
          close: () => set.delete(listener),
        };
      },
      searchFiles: async () => [],
      listMentionThreads: async () => all.threads,
      attach: async ({ name, size }) => image(name, size),
      discardAttachment: async () => {},
      ...composeOverrides,
    },
    newThread: {
      listCheckouts: async (root) => all.checkouts[root] ?? null,
      getStartingContext: async () => ({
        agentsMd: [],
        globalMemory: false,
        projectMemory: false,
        skills: 0,
        actions: 0,
      }),
      searchFiles: async () => [],
      listMentionThreads: async (root) =>
        all.threads.filter((t) => t.projectRoot === root),
      start: async (thread) => {
        all.started.push(thread);
      },
    },
    threadActions: {
      rename: async (id, title) => change(id, { title }),
      setDone: async (id, done, confirmedTaskId) => {
        const loses = done ? all.losesWork[id] : undefined;
        if (loses && loses.task.id !== confirmedTaskId) return loses;
        change(id, { done });
        return null;
      },
      delete: remove,
      openSideThread: async () => {},
      deleteSubAgent: remove,
      stopTerminal: async () => {},
    },
    usage: {
      listQuotas: async () => all.quotas,
      resumeAtReset: async (id) => {
        const limit = all.rateLimits[id];
        if (limit) setLimit(id, { ...limit, armed: true });
      },
      resumeNow: async (id) => setLimit(id, null),
      dismissLimit: async (id) => setLimit(id, null),
      forgetLimit: async (id) => setLimit(id, null),
    },
    board: {
      get: async (root) => boardOf(root),
      listSummaries: async () =>
        Object.entries(all.boards).map(([projectRoot, { tasks }]) => {
          const count = (status: Task["status"]) =>
            tasks.filter((t) => t.status === status).length;
          return {
            projectRoot,
            backlog: count("backlog"),
            todo: count("todo"),
            inProgress: count("in_progress"),
            review: count("review"),
            done: count("done"),
          };
        }),
      openProjectThread: async (root) => `project-${root}`,
      createTask: async (root, fields) => {
        const { tasks } = boardOf(root);
        const number = 1 + Math.max(0, ...tasks.map((t) => t.number));
        const status = fields.status ?? "backlog";
        const task: Task = {
          id: `task-${number}`,
          projectId: root,
          number,
          description: "",
          priority: "medium",
          size: null,
          epicId: null,
          position: 0,
          threadId: null,
          startedByProject: false,
          createdAt: 0,
          updatedAt: 0,
          startedAt: null,
          completedAt: null,
          agent: {},
          ...fields,
          status,
        };
        changeBoard(root, {
          tasks: placeTask([...tasks, task], task.id, status, null),
        });
        return task;
      },
      updateTask: async (id, patch) => changeTask(id, patch),
      moveTask: async (id, status, beforeId) =>
        changeTasks(id, (tasks) => placeTask(tasks, id, status, beforeId)),
      deleteTask: async (id) =>
        changeTasks(id, (tasks) => tasks.filter((t) => t.id !== id)),
      startTask: async (id) => {
        const threadId = `thread-${id}`;
        changeTask(id, { status: "in_progress", threadId });
        return threadId;
      },
      finishTask: async (id, { isConfirmed = false } = {}) => {
        const tasks = Object.values(all.boards).flatMap((b) => b.tasks);
        const threadId = tasks.find((t) => t.id === id)?.threadId;
        const loses = threadId ? all.losesWork[threadId] : undefined;
        if (loses && !isConfirmed) return loses.changes;
        changeTask(id, { status: "done" });
        return null;
      },
      createEpic: async (
        root,
        { title, description = "", color = "#f97316" },
      ) => {
        const { epics } = boardOf(root);
        const epic: Epic = {
          id: `epic-${epics.length + 1}`,
          projectId: root,
          title,
          description,
          color,
          position: epics.length + 1,
          archived: false,
          createdAt: 0,
          updatedAt: 0,
        };
        changeBoard(root, { epics: [...epics, epic] });
        return epic;
      },
      updateEpic: async (id, patch) =>
        changeEpics(id, (epics) =>
          epics.map((e) => (e.id === id ? { ...e, ...patch } : e)),
        ),
      deleteEpic: async (id) =>
        changeEpics(id, (epics) => epics.filter((e) => e.id !== id)),
      removeProject: async (root) => {
        delete all.boards[root];
        all.projects = all.projects.filter((p) => p.rootPath !== root);
        all.threads = all.threads.filter((t) => t.projectRoot !== root);
      },
      subscribe: (root, onChange, onMissed) => {
        const set = boardListeners.get(root) ?? new Set();
        const listener = { onChange, onMissed };
        boardListeners.set(root, set.add(listener));
        return {
          ready: Promise.resolve(),
          close: () => set.delete(listener),
        };
      },
      ...boardOverrides,
    },
    review: {
      getDiff: async (_, source) => all.diffs[source] ?? null,
      getFileDiff: async (_, source, { path }) =>
        all.diffs[source]?.files.find((f) => f.path === path) ?? null,
      listComments: async (id) => all.comments[id] ?? [],
      addComment: async (id, comment) =>
        changeComments(id, (comments) =>
          comments.some((c) => c.id === comment.id)
            ? comments
            : [...comments, comment],
        ),
      editComment: async (id, commentId, body) =>
        changeComments(id, (comments) =>
          comments.map((c) => (c.id === commentId ? { ...c, body } : c)),
        ),
      deleteComments: async (id, ids) =>
        changeComments(id, (comments) =>
          comments.filter((c) => !ids.includes(c.id)),
        ),
      subscribeComments: (id, onChange, onMissed) => {
        const set = commentListeners.get(id) ?? new Set();
        const listener = { onChange, onMissed };
        commentListeners.set(id, set.add(listener));
        return {
          ready: Promise.resolve(),
          close: () => set.delete(listener),
        };
      },
    },
    files: {
      listFolder: async (_, folder) => {
        const within = folder === null ? "" : `${folder}/`;
        const entries = new Map<string, DirEntryInfo>();
        for (const path of Object.keys(all.files)) {
          if (!path.startsWith(within)) continue;
          const [name, ...rest] = path.slice(within.length).split("/");
          const isDir = rest.length > 0;
          const entry = { name, path: within + name, isDir, canOpen: true };
          entries.set(name, entry);
        }
        return [...entries.values()].sort(
          (a, b) =>
            Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name),
        );
      },
      search: async (_, query) =>
        Object.keys(all.files)
          .filter((path) => query.split(/\s+/).every((w) => path.includes(w)))
          .map((path) => ({
            name: path.slice(path.lastIndexOf("/") + 1),
            path,
            isDir: false,
            canOpen: true,
          })),
      getChanges: async () => all.changes,
      readText: async (_, path) => {
        const file = fileAt(path);
        return wholeText(path, typeof file === "string" ? file : null);
      },
      readBytes: async (_, path) => {
        const file = fileAt(path);
        return typeof file === "string" ? new TextEncoder().encode(file) : file;
      },
    },
    git: {
      listBranches: async () => all.branches,
      listWorktrees: async () =>
        all.branches && [
          {
            path: "/code",
            branch: all.branches.find((b) => b.isCurrent)?.name ?? null,
            isPrimary: true,
            isCurrent: true,
          },
          ...all.worktrees,
        ],
      switchBranch: async (_, branch, base) => {
        const there = (all.branches ?? []).map((b) => b.name);
        if (base !== null) there.push(branch);
        all.branches = there.map((name) => ({
          name,
          isCurrent: name === branch,
        }));
      },
      createWorktree: async (_, branch, base) => {
        if (base !== null)
          all.branches?.push({ name: branch, isCurrent: false });
        const path = `/code.worktrees/${branch}`;
        all.worktrees = [...all.worktrees, { path, branch, isPrimary: false }];
        return path;
      },
      deleteWorktree: async (_, path) => {
        all.worktrees = all.worktrees.filter((w) => w.path !== path);
      },
      deleteBranch: async (_, branch) => {
        all.branches = all.branches?.filter((b) => b.name !== branch) ?? null;
      },
    },
    preferences: {
      get: async () => all.preferences as HostPreferences,
      set: async (patch) => {
        all.preferences = { ...all.preferences, ...patch };
        return all.preferences as HostPreferences;
      },
    },
    drafts: {
      get: async (of) => all.drafts[JSON.stringify(of)] ?? null,
      set: async (of: DraftOf, draft) => {
        const key = JSON.stringify(of);
        const there = all.drafts[key];
        if (there && there.updatedAt >= draft.updatedAt) return there;
        all.drafts[key] = draft;
        for (const { onChange } of draftListeners.get(key) ?? []) {
          onChange(draft.updatedAt);
        }
        return draft;
      },
      subscribe: (of, onChange, onMissed) => {
        const key = JSON.stringify(of);
        const set = draftListeners.get(key) ?? new Set();
        const listener = { onChange, onMissed };
        draftListeners.set(key, set.add(listener));
        return {
          ready: Promise.resolve(),
          close: () => set.delete(listener),
        };
      },
    },
    setQueue,
    emit,
    miss: () => {
      for (const set of listening.values()) {
        for (const listener of set) listener.onMissed?.();
      }
      for (const set of queueListeners.values()) {
        for (const listener of set) listener.onMissed?.();
      }
      for (const set of boardListeners.values()) {
        for (const listener of set) listener.onMissed?.();
      }
      for (const set of commentListeners.values()) {
        for (const listener of set) listener.onMissed?.();
      }
      for (const set of draftListeners.values()) {
        for (const listener of set) listener.onMissed?.();
      }
    },
    replace: (id) => {
      for (const listener of listening.get(id) ?? []) listener.onReplaced?.();
    },
    listeners: (id) => listening.get(id)?.size ?? 0,
  };
}
