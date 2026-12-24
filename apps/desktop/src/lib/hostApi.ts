import type { AgentPick, HostApi, QueueItem } from "@ai-leash/core/host";
import {
  THREAD_EVENT_TYPES,
  type ThreadEvent,
} from "@ai-leash/core/transcript";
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
};
