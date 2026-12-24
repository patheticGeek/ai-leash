import type { HostApi, MentionThread } from "@ai-leash/core/host";
import { isThreadQuery, threadsForQuery } from "@ai-leash/core/text";
import type { MentionCandidate } from "@ai-leash/core/types";
import { useEffect, useState } from "react";

/** Between two letters, while one types on. */
const REST_MS = 80;

const NO_FILES: readonly MentionCandidate[] = [];
const NO_THREADS: readonly MentionThread[] = [];

/** What the `@query` being typed in a thread's message may mean; null while
 * none is. The last answer stays until the next one is there. */
export function useMentionSearch(
  host: HostApi,
  threadId: string,
  query: string | null,
) {
  const [files, setFiles] = useState(NO_FILES);
  const [threads, setThreads] = useState(NO_THREADS);
  const isOpen = query !== null;

  // Read again each time one begins: there may be new ones.
  useEffect(() => {
    if (!isOpen) return;
    let isStale = false;
    host.compose.listMentionThreads(threadId).then(
      (all) => {
        if (!isStale) setThreads(all);
      },
      () => {},
    );
    return () => {
      isStale = true;
    };
  }, [host, threadId, isOpen]);

  useEffect(() => {
    if (query === null || isThreadQuery(query)) {
      setFiles(NO_FILES);
      return;
    }
    let isStale = false;
    const timer = setTimeout(() => {
      host.compose.searchFiles(query, { threadId, checkoutPath: null }).then(
        (found) => {
          if (!isStale) setFiles(found);
        },
        () => {},
      );
    }, REST_MS);
    return () => {
      isStale = true;
      clearTimeout(timer);
    };
  }, [host, threadId, query]);

  return {
    files,
    threads: query === null ? NO_THREADS : threadsForQuery(query, threads),
  };
}
