import type { HostApi } from "@ai-leash/core/host";
import {
  THREAD_EVENT_TYPES,
  type ThreadEvent,
} from "@ai-leash/core/transcript";
import type { ThreadSummary } from "@ai-leash/core/types";
import type { RemoteTransport } from "./remoteTransport";

// The names of the computer's methods and topics. The only place that has
// them: `crates/protocol` decides what they are.
const METHODS = {
  list: "threads.list",
  listProjects: "threads.list_projects",
  get: "threads.get",
  loadHistory: "threads.load_history",
  getContextUsage: "threads.get_context_usage",
  getRateLimitResume: "threads.get_rate_limit_resume",
} as const;
const threadTopic = (threadId: string) => `thread:${threadId}`;

/** One computer's `HostApi`, over its connection. Not connected to the app
 * yet: the plugin has no request channel. */
export function createRemoteHost(transport: RemoteTransport): HostApi {
  // A result is always an object, with what was asked for under a name. That's
  // taken for core's type as it is: once the protocol has a shape of its own
  // for each, this is where one becomes the other.
  const call = async <T>(method: string, name: string, params: object = {}) =>
    ((await transport.request(method, params)) as Record<string, T>)[name];
  return {
    threads: {
      list: () => call(METHODS.list, "threads"),
      listProjects: () => call(METHODS.listProjects, "projects"),
      get: (threadId) =>
        call<ThreadSummary>(METHODS.get, "thread", { threadId }).catch(
          (e: unknown) => {
            if ((e as { code?: string } | null)?.code === "not_found")
              return null;
            throw e;
          },
        ),
      loadHistory: (threadId) =>
        call(METHODS.loadHistory, "messages", { threadId }),
      getContextUsage: (threadId) =>
        call(METHODS.getContextUsage, "usage", { threadId }),
      getRateLimitResume: (threadId) =>
        call(METHODS.getRateLimitResume, "rateLimit", { threadId }),
      subscribe: (
        threadId,
        { types = THREAD_EVENT_TYPES, onEvent, onMissed },
      ) =>
        transport.subscribe(
          threadTopic(threadId),
          (payload) => {
            // Also leaves out what the topic has besides, or a newer computer
            // sends.
            const event = payload as ThreadEvent;
            if (types.includes(event.type)) onEvent(event);
          },
          () => onMissed?.(),
        ),
    },
  };
}
