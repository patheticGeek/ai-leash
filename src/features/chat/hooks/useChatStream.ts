import { useCallback, useEffect, useSyncExternalStore } from "react";
import { api } from "../../../lib/tauriApi";
import {
  type ChatStreamState,
  chatStreamState,
  clearAcpRestoreFailed,
  type EntriesUpdate,
  NEW_THREAD_STATE,
  type PanelEntry,
  peekChatStream,
  reloadChatHistory,
  retainChatStream,
  setChatStreamEntries,
  setChatStreamUsage,
  subscribeChatStream,
} from "../chatStreams";

const noop = () => () => {};

// A chat's view of its stream (`chatStreams.ts`): its transcript
// (`entries`), token usage, system prompt, error banner and the rest of what
// the `chat://{sessionId}/...` events drive. The state lives in that module,
// not here, so a chat tab paused while hidden still gets its reply; this
// only reads it, and starts the stream while the chat is mounted. Doesn't
// own whether a turn is in flight (`sending` in `ChatPanel.tsx` is derived
// from backend-global state, not from this stream).
//
// `sessionId` is null for a still-unsent new thread: nothing to load or
// listen to. When its first message gives it an id, `ChatPanel` starts its
// stream (`startNewThreadStream`) and the listeners attach once this hook
// sees the id — `whenChatStreamListening` is how the send waits for that.
export function useChatStream(sessionId: string | null) {
  const subscribe = useCallback(
    (listener: () => void) =>
      sessionId ? subscribeChatStream(sessionId, listener) : noop(),
    [sessionId],
  );
  const state = useSyncExternalStore(subscribe, () =>
    sessionId ? chatStreamState(sessionId) : NEW_THREAD_STATE,
  );
  useEffect(() => {
    if (!sessionId) return;
    return retainChatStream(sessionId, { start: true });
  }, [sessionId]);

  const rateLimit = state.rateLimit;
  return {
    ...state,
    setEntries: (update: PanelEntry[] | EntriesUpdate) => {
      if (sessionId) setChatStreamEntries(sessionId, update);
    },
    setUsage: (usage: ChatStreamState["usage"]) => {
      if (sessionId) setChatStreamUsage(sessionId, usage);
    },
    reloadHistory: () => {
      if (sessionId) reloadChatHistory(sessionId);
    },
    clearAcpRestoreFailed: () => {
      if (sessionId) clearAcpRestoreFailed(sessionId);
    },
    claudeRateLimit: rateLimit,
    claudeAutoResumeArmed: rateLimit?.armed ?? false,
    armClaudeAutoResume: () =>
      sessionId ? api.armRateLimitResume(sessionId) : Promise.resolve(),
    dismissClaudeRateLimit: () =>
      sessionId ? api.dismissRateLimitResume(sessionId) : Promise.resolve(),
  };
}

// One field of a chat's stream state, for a hook that needs just that
// (`useChatSession`'s agent mode), without starting or creating the stream:
// null until something has opened it.
export function useChatStreamField<K extends keyof ChatStreamState>(
  sessionId: string | null,
  field: K,
): ChatStreamState[K] | null {
  const subscribe = useCallback(
    (listener: () => void) =>
      sessionId ? subscribeChatStream(sessionId, listener) : noop(),
    [sessionId],
  );
  return useSyncExternalStore(subscribe, () =>
    sessionId ? (peekChatStream(sessionId)?.[field] ?? null) : null,
  );
}
