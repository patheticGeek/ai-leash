import { useEffect, useRef, useState } from "react";
import { threadReady } from "../../../store";
import type { ThreadBackend } from "../threadBackend";

// Connects a backend that supports it (`caps.warmup` — an ACP agent's
// subprocess) as soon as it's picked for this thread, rather than
// waiting for the first message — see `Backend::warm`'s doc comment. This
// is what lets a `session/load` resume failure surface (as
// `ThreadInfo.sessionLost`) before there's a
// typed message a send could strand: the composer clears the input as soon as
// it sends.
//
// `reconnect()` re-triggers the same connect — after a resume failure
// ("Start a new agent session" in `TranscriptNotices`; the backend's already dropped
// the stale session id by then, see `drive_acp_connection`, so this goes
// straight to a fresh `session/new`) and after `/clear`.
//
// Never for a still-unsent new thread (`threadId` null): connecting would
// start an agent session for a thread that may never be used. Its pickers
// read the cached catalog instead, and its first send connects (applying its
// picks — see `AcpBackend::send`).
export function useBackendWarmup(
  threadId: string | null,
  backend: ThreadBackend,
) {
  const [nonce, setNonce] = useState(0);
  // What it last warmed: this effect runs again each time a thread that was
  // hidden is shown (`pauseWhenHidden`), which isn't a reason to reconnect.
  const warmed = useRef<{
    backend: ThreadBackend;
    threadId: string;
    nonce: number;
  } | null>(null);
  useEffect(() => {
    if (!threadId || !backend.caps.warmup || !backend.ready) return;
    const last = warmed.current;
    if (
      last &&
      last.backend === backend &&
      last.threadId === threadId &&
      last.nonce === nonce
    ) {
      return;
    }
    warmed.current = { backend, threadId, nonce };
    threadReady(threadId)
      .then(() => backend.warm(threadId))
      .catch(() => {});
  }, [backend, threadId, nonce]);

  return { reconnect: () => setNonce((n) => n + 1) };
}
