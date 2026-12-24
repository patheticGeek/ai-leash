import type { HostApi, ThreadListener, ThreadsApi } from "@ai-leash/core/host";
import type { ThreadEvent } from "@ai-leash/core/transcript";
import type {
  ContextUsagePayload,
  PersistedMessage,
  ProjectSummary,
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
  /** Messages in a page of `history`; all of them when left out. */
  pageSize?: number;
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
}

/** A host in memory. `overrides` replace its calls, to hold one back or make
 * it fail. */
export function createFakeHost(
  data: Partial<FakeHostData> = {},
  overrides: Partial<ThreadsApi> = {},
): FakeHost {
  const all: FakeHostData = {
    threads: [],
    projects: [],
    history: {},
    usage: {},
    rateLimits: {},
    ...data,
  };
  const listening = new Map<string, Set<ThreadListener>>();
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
    emit: (id, event) => {
      for (const { types, onEvent } of listening.get(id) ?? []) {
        if (!types || types.includes(event.type)) onEvent(event);
      }
    },
    miss: () => {
      for (const set of listening.values()) {
        for (const listener of set) listener.onMissed?.();
      }
    },
    replace: (id) => {
      for (const listener of listening.get(id) ?? []) listener.onReplaced?.();
    },
    listeners: (id) => listening.get(id)?.size ?? 0,
  };
}
