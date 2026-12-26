import {
  isTurnRunning,
  isWaitingForTurn,
  type SentMessage,
  turnMark,
} from "@ai-leash/core/transcript";
import type { QueuedMessage } from "@ai-leash/core/types";
import { useEffect, useState } from "react";
import type { ThreadStreamState, ThreadStreams } from "./threadStreams";

/** Whether the user waits for what they sent in a thread: it's on its way, or
 * its turn runs. Not for a turn nobody asked for (`ThreadInfo.isAutonomous`):
 * that neither shows Stop nor keeps a message back. `threadId` is null for a
 * new one. */
export function useUserTurn(
  streams: ThreadStreams,
  threadId: string | null,
  stream: ThreadStreamState,
  queue: readonly QueuedMessage[],
) {
  const { pending, info } = stream;
  const mark = turnMark(stream);
  // The mark of the turn the user stopped: it's over for them, though its agent
  // can take a moment to end it.
  const [stopped, setStopped] = useState<string | null>(null);
  // What went out last. Its agent may have to start first, so it's on its way
  // until the host says what came of it.
  const [sent, setSent] = useState<SentMessage | null>(null);
  if (sent && sent.mark !== mark) setSent(null);

  // It has to wait after all, as another turn began meanwhile: the queue shows
  // it from here on.
  const isQueued =
    pending !== null && queue.some((m) => m.clientId === pending.clientId);
  useEffect(() => {
    if (!threadId || !isQueued) return;
    streams.setPending(threadId, null);
    setSent(null);
  }, [streams, threadId, isQueued]);

  return {
    isWaiting:
      pending !== null ||
      (mark !== stopped &&
        ((isTurnRunning(stream) && !info.isAutonomous) ||
          isWaitingForTurn(stream, sent))),
    onSent: (clientId: string) => setSent({ clientId, mark }),
    onNotSent: () => setSent(null),
    onStop: () => setStopped(mark),
  };
}
