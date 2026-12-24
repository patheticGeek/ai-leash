import type { HostApi } from "@ai-leash/core/host";
import {
  type RemoteProject,
  type RemoteThread,
  readRateLimit,
  readThreadEvent,
  readTranscript,
  readUsage,
} from "@ai-leash/core/remote";
import { THREAD_EVENT_TYPES } from "@ai-leash/core/transcript";
import type { ProjectSummary, ThreadSummary } from "@ai-leash/core/types";
import type { RemoteTransport } from "./remoteTransport";

/** What a computer says of its threads by itself, whether asked or not. */
export interface RemoteLists {
  threads: readonly RemoteThread[];
  projects: readonly RemoteProject[];
}

/** One computer's `HostApi`, over its connection. */
export function createRemoteHost(
  transport: RemoteTransport,
  getLists: () => RemoteLists,
): HostApi {
  return {
    threads: {
      list: async () => getLists().threads.map(threadSummary),
      listProjects: async () => getLists().projects.map(projectSummary),
      get: async (threadId) => {
        try {
          const { thread } = await transport.request("threads.get", {
            threadId,
          });
          return threadSummary(thread);
        } catch (e) {
          if ((e as { code?: string } | null)?.code === "not_found")
            return null;
          throw e;
        }
      },
      loadHistory: async (threadId, before) => {
        const page = await transport.request("threads.history", {
          threadId,
          before,
        });
        return { messages: readTranscript(page.items), before: page.before };
      },
      getContextUsage: async (threadId) => {
        const { usage } = await transport.request("threads.status", {
          threadId,
        });
        return readUsage(usage);
      },
      getRateLimitResume: async (threadId) => {
        const { rateLimit } = await transport.request("threads.status", {
          threadId,
        });
        return readRateLimit(rateLimit);
      },
      subscribe: (
        threadId,
        { types = THREAD_EVENT_TYPES, onEvent, onMissed, onReplaced },
      ) =>
        transport.subscribe(
          `thread:${threadId}`,
          (event) => {
            if (event.type === "history_changed") return onReplaced?.();
            const read = readThreadEvent(event);
            if (read && types.includes(read.type)) onEvent(read);
          },
          () => onMissed?.(),
        ),
    },
  };
}

// What a phone isn't told is left as for a thread that has none.
const threadSummary = (thread: RemoteThread): ThreadSummary => ({
  id: thread.id,
  title: thread.title,
  projectId: thread.projectId,
  // The computer's folders are its own business: this only tells them apart.
  projectRoot: thread.projectId,
  updatedAt: thread.updatedAt,
  lastReplyAt: thread.lastReplyAt,
  done: false,
  worktreePath: null,
  backend: null,
  model: null,
  effort: null,
  agentMode: null,
  permissionMode: null,
  role: thread.isBoard ? "project" : null,
  taskId: null,
  taskNumber: thread.taskNumber,
});

const projectSummary = ({
  id,
  name,
  lastOpenedAt,
}: RemoteProject): ProjectSummary => ({
  id,
  rootPath: id,
  name,
  createdAt: lastOpenedAt,
  updatedAt: lastOpenedAt,
  lastOpenedAt,
  iconPath: null,
});
