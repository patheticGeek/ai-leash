import type { HostClient } from "@ai-leash/core/host";
import { isThreadQuery, threadsForQuery } from "@ai-leash/core/text";
import type {
  CheckoutRef,
  HostMethods,
  HostTopics,
  MentionableFile,
  Thread,
} from "@ai-leash/core/types";
import { useEffect, useMemo, useState } from "react";

/** Between two letters, while one types on. */
const REST_MS = 80;

const NO_FILES: readonly MentionableFile[] = [];
const NO_THREADS: readonly Thread[] = [];

/** What the `@query` being typed in a message may mean; null while none is.
 * `checkout`: the thread's, or where a new one is to start. The last answer
 * stays until the next one is there. */
export function useMentionSearch(
  host: HostClient<HostMethods, HostTopics>,
  checkout: CheckoutRef,
  query: string | null,
) {
  const [files, setFiles] = useState(NO_FILES);
  const [threads, setThreads] = useState(NO_THREADS);
  const isOpen = query !== null;
  // The same for as long as it's the same place, whatever `checkout` is made
  // of.
  const key = JSON.stringify(checkout);
  const place = useMemo<CheckoutRef>(() => JSON.parse(key), [key]);

  // Read again each time one begins: there may be new ones.
  useEffect(() => {
    if (!isOpen) return;
    const { threadId, projectId } = place;
    let isStale = false;
    host.request("composer.mentionable_threads", { threadId, projectId }).then(
      (answer) => {
        if (!isStale) setThreads(answer.threads);
      },
      () => {},
    );
    return () => {
      isStale = true;
    };
  }, [host, place, isOpen]);

  useEffect(() => {
    if (query === null || isThreadQuery(query)) {
      setFiles(NO_FILES);
      return;
    }
    let isStale = false;
    const timer = setTimeout(() => {
      const search = { checkout: place, query };
      host.request("composer.mentionable_files", search).then(
        (answer) => {
          if (!isStale) setFiles(answer.files);
        },
        () => {},
      );
    }, REST_MS);
    return () => {
      isStale = true;
      clearTimeout(timer);
    };
  }, [host, place, query]);

  return {
    files,
    threads: query === null ? NO_THREADS : threadsForQuery(query, threads),
  };
}
