import type { RemoteThread } from "@ai-leash/core/remote";
import { useEffect, useState } from "react";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink } from "./link/hostLink";

/** A thread as the list has it. One that's done isn't in there, unless it runs:
 * the computer is asked for that. `threadId`: null for one that's neither, as a
 * sub-agent. */
export function useThreadRow(
  host: ThreadHost,
  { id: computerId, phase, threads, done }: ComputerLink,
  threadId: string | null,
): RemoteThread | undefined {
  const listed = threads.find((t) => t.id === threadId);
  const [kept, setKept] = useState<{
    computerId: string;
    thread: RemoteThread;
  } | null>(null);
  // What it was stays while it goes from the list to the done ones.
  if (listed && listed !== kept?.thread) {
    setKept({ computerId, thread: listed });
  }
  const version = done?.version;
  const isMissing =
    threadId !== null &&
    !listed &&
    version !== undefined &&
    phase === "connected";

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` says when to read it again
  useEffect(() => {
    if (!isMissing) return;
    let isStale = false;
    host.loadThread(threadId).then(
      (thread) => {
        if (!isStale) setKept(thread && { computerId, thread });
      },
      () => {},
    );
    return () => {
      isStale = true;
    };
  }, [host, computerId, threadId, isMissing, version]);

  if (listed) return listed;
  const isIt =
    done !== null &&
    kept?.computerId === computerId &&
    kept.thread.id === threadId;
  return isIt ? kept.thread : undefined;
}
