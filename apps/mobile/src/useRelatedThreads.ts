import { useEffect, useState } from "react";
import type { RelatedThreads, ThreadHost } from "./host/threadHosts";

const NONE: RelatedThreads = { subAgents: [], sideThreads: [], terminals: [] };

/** The computer tells of a turn's start and end a moment before it says the same
 * here. */
const AGAIN_AFTER_MS = 1000;

/** The threads that belong to one, and what runs under it, read again whenever `version` changes.
 * Null until they're known; what there was stays when they can't be read. */
export function useRelatedThreads(
  host: ThreadHost,
  threadId: string | null,
  version: string,
): RelatedThreads | null {
  const [read, setRead] = useState<{
    threadId: string;
    related: RelatedThreads;
  } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` says when to read again
  useEffect(() => {
    if (!threadId) return;
    let isStale = false;
    const load = () =>
      host.loadRelated(threadId).then(
        (related) => {
          if (!isStale) setRead({ threadId, related });
        },
        () => {},
      );
    load();
    const timer = setTimeout(load, AGAIN_AFTER_MS);
    return () => {
      isStale = true;
      clearTimeout(timer);
    };
  }, [host, threadId, version]);
  if (!threadId) return NONE;
  return read?.threadId === threadId ? read.related : null;
}
