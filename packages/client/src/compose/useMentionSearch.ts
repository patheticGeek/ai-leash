import type {
  HostApi,
  MentionThread,
  NewThreadPlace,
} from "@ai-leash/core/host";
import { isThreadQuery, threadsForQuery } from "@ai-leash/core/text";
import type { MentionCandidate } from "@ai-leash/core/types";
import { useEffect, useState } from "react";

/** Between two letters, while one types on. */
const REST_MS = 80;

const NO_FILES: readonly MentionCandidate[] = [];
const NO_THREADS: readonly MentionThread[] = [];

/** What the `@query` being typed in a message may mean; null while none is.
 * `where`: the thread it's for, or the place of one that isn't there yet. The last answer stays until the next one is there. */
export function useMentionSearch(
  host: HostApi,
  where: string | NewThreadPlace,
  query: string | null,
) {
  const [files, setFiles] = useState(NO_FILES);
  const [threads, setThreads] = useState(NO_THREADS);
  const isOpen = query !== null;
  // Apart, so that saying the same place again reads nothing again.
  const isNew = typeof where !== "string";
  const threadId = isNew ? null : where;
  const projectRoot = isNew ? where.projectRoot : null;
  const worktreePath = isNew ? where.worktreePath : null;

  // Read again each time one begins: there may be new ones.
  useEffect(() => {
    if (!isOpen) return;
    let isStale = false;
    const listed =
      threadId === null
        ? host.newThread.listMentionThreads(projectRoot)
        : host.compose.listMentionThreads(threadId);
    listed.then(
      (all) => {
        if (!isStale) setThreads(all);
      },
      () => {},
    );
    return () => {
      isStale = true;
    };
  }, [host, threadId, projectRoot, isOpen]);

  useEffect(() => {
    if (query === null || isThreadQuery(query)) {
      setFiles(NO_FILES);
      return;
    }
    let isStale = false;
    const timer = setTimeout(() => {
      const found =
        threadId === null
          ? host.newThread.searchFiles(query, { projectRoot, worktreePath })
          : host.compose.searchFiles(query, { threadId, checkoutPath: null });
      found.then(
        (files) => {
          if (!isStale) setFiles(files);
        },
        () => {},
      );
    }, REST_MS);
    return () => {
      isStale = true;
      clearTimeout(timer);
    };
  }, [host, threadId, projectRoot, worktreePath, query]);

  return {
    files,
    threads: query === null ? NO_THREADS : threadsForQuery(query, threads),
  };
}
