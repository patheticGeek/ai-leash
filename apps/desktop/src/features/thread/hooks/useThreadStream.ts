import {
  type ThreadStreamState,
  useThreadStream as useSharedThreadStream,
  useThreadStreamField as useSharedThreadStreamField,
} from "@ai-leash/client/threads";
import { api } from "../../../lib/tauriApi";
import { threadStreams } from "../threadStreams";

// A thread's view of its stream (`@ai-leash/client/threads`), with what the
// thread can do about a usage limit. `clearAcpRestoreFailed` is called by
// `ThreadView.tsx` right before it retries the connection (see
// `Backend::warm`); `useThread` adopts `agentMode` as this thread's pick;
// `useTurnDurations` freezes a reply's "Worked for" at `turnEndedAt`, not at
// whenever a thread that was hidden when it ended gets shown again. Whether a
// turn is in flight isn't here: `sending` in `ThreadView.tsx` is derived from
// backend-global state.
export function useThreadStream(threadId: string | null) {
  const stream = useSharedThreadStream(threadStreams, threadId);
  return {
    ...stream,
    autoResumeArmed: stream.rateLimit?.armed ?? false,
    armAutoResume: () =>
      threadId ? api.armRateLimitResume(threadId) : Promise.resolve(),
    resumeRateLimitNow: () =>
      threadId ? api.resumeRateLimitNow(threadId) : Promise.resolve(),
    dismissRateLimit: () =>
      threadId ? api.dismissRateLimitResume(threadId) : Promise.resolve(),
  };
}

// One field of it, without starting or creating the stream: null until
// something has opened it.
export function useThreadStreamField<K extends keyof ThreadStreamState>(
  threadId: string | null,
  field: K,
): ThreadStreamState[K] | null {
  return useSharedThreadStreamField(threadStreams, threadId, field);
}
