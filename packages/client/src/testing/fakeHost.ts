import type {
  ComposeApi,
  HostApi,
  LosesWork,
  NewThread,
  OutgoingMessage,
  ProjectCheckouts,
  QueueItem,
  ThreadListener,
  ThreadsApi,
} from "@ai-leash/core/host";
import type { ThreadEvent } from "@ai-leash/core/transcript";
import type {
  Attachment,
  ContextUsagePayload,
  PersistedMessage,
  ProjectSummary,
  QuotaSnapshot,
  RateLimitResume,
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

/** A host in memory. `overrides` replace its calls, to hold one back or make
 * it fail. */
export function createFakeHost(
  data: Partial<FakeHostData> = {},
  overrides: Partial<ThreadsApi> = {},
  composeOverrides: Partial<ComposeApi> = {},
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
    setQueue,
    emit,
    miss: () => {
      for (const set of listening.values()) {
        for (const listener of set) listener.onMissed?.();
      }
      for (const set of queueListeners.values()) {
        for (const listener of set) listener.onMissed?.();
      }
    },
    replace: (id) => {
      for (const listener of listening.get(id) ?? []) listener.onReplaced?.();
    },
    listeners: (id) => listening.get(id)?.size ?? 0,
  };
}
