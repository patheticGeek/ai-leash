import { useEffect, useRef } from "react";
import { threadMade } from "../../../data/threads";
import { host } from "../../../lib/host";

async function connect(threadId: string): Promise<void> {
  await threadMade(threadId);
  await host.request("threads.connect", { threadId });
}

// Has a thread's agent start as the thread is opened, rather than with its next
// message: its commands are there to pick from, and that a session can't be
// taken up again shows (as `ThreadInfo.sessionLost`) before there's a typed
// message in the way. The host sees to it when another agent is picked.
//
// `reconnect` does it again, after a session was lost ("Start a new agent
// session" in `TranscriptNotices`).
//
// Never for a new thread, which has no id yet: that would start a session for a
// thread that may never be used.
export function useAgentConnection(threadId: string | null, isReady: boolean) {
  // This effect runs again each time a thread that was hidden is shown
  // (`pauseWhenHidden`), which isn't a reason to reconnect.
  const connected = useRef<string | null>(null);
  useEffect(() => {
    if (!isReady) connected.current = null;
    if (!isReady || !threadId || connected.current === threadId) return;
    connected.current = threadId;
    // What's wrong with the agent, the thread says itself.
    connect(threadId).catch(() => {});
  }, [threadId, isReady]);

  return {
    reconnect: () => {
      if (threadId) connect(threadId).catch(() => {});
    },
  };
}
