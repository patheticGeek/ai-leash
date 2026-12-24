import type { HostApi } from "@ai-leash/core/host";
import {
  THREAD_EVENT_TYPES,
  type ThreadEvent,
} from "@ai-leash/core/transcript";
import { listen } from "@tauri-apps/api/event";
import { api } from "./tauriApi";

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
    subscribe: (threadId, { types = THREAD_EVENT_TYPES, onEvent }) => {
      const unlistens = types.map((type) =>
        listen<unknown>(`thread://${threadId}/${type}`, (e) =>
          onEvent({ type, payload: e.payload } as ThreadEvent),
        ),
      );
      return {
        ready: Promise.all(unlistens).then(() => {}),
        close: () => {
          for (const unlisten of unlistens) unlisten.then((f) => f());
        },
      };
    },
  },
};
