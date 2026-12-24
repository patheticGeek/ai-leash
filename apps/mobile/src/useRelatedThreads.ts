import { useEffect, useState } from "react";
import type { RelatedThreads, ThreadHost } from "./host/threadHosts";

const NONE: RelatedThreads = { subAgents: [], sideThreads: [] };

/** The threads that belong to one, read again whenever `version` changes.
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
    host.loadRelated(threadId).then(
      (related) => {
        if (!isStale) setRead({ threadId, related });
      },
      () => {},
    );
    return () => {
      isStale = true;
    };
  }, [host, threadId, version]);
  if (!threadId) return NONE;
  return read?.threadId === threadId ? read.related : null;
}
