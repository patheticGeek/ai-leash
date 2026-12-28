import { readFolder } from "@ai-leash/client/files";
import {
  ACTIONS,
  BACKGROUND_TERMINALS,
  TERMINALS,
  THREADS,
  useTopic,
} from "@ai-leash/client/topics";
import {
  mentionNeeds,
  mentionResolver,
  type ResolveMention,
  threadIdsForHandle,
  threadSourceLabel,
} from "@ai-leash/core/text";
import type { CheckoutRef, FolderEntry } from "@ai-leash/core/types";
import { useEffect, useState } from "react";
import type { ComputerHost } from "./link/computerHosts";

type Named = { id: string; label: string } | null;

/** What the mention tokens in `text` name on the computer, for the chips of the
 * message box of `threadId` (null: the new thread's) in `checkout`. The phone
 * has none of the computer's Browser tabs, so those keep their handle. */
export function useMentionLookup(
  { host, topics, loader }: ComputerHost,
  {
    text,
    threadId,
    checkout,
  }: { text: string; threadId: string | null; checkout: CheckoutRef },
): ResolveMention {
  const needs = mentionNeeds(text);
  const known = useTopic(
    topics,
    THREADS,
    needs.threads.length > 0 || needs.terminals ? {} : null,
  ).value;
  const rows = needs.threads.map((handle) => {
    if (!known) return undefined;
    const ids = threadIdsForHandle(handle, known.byId.keys());
    return ids.length === 1 ? known.byId.get(ids[0]) : undefined;
  });

  // Those the computer doesn't tell of by itself (done long ago, sub-agents).
  const [found, setFound] = useState<Record<string, Named>>({});
  const missing = JSON.stringify(
    known ? needs.threads.filter((_, i) => !rows[i]) : [],
  );
  useEffect(() => {
    for (const handle of JSON.parse(missing) as string[]) {
      loader.find(handle).then(
        ({ thread, subAgent }) => {
          const named = thread
            ? { id: thread.id, label: threadSourceLabel(thread) }
            : subAgent
              ? { id: subAgent.id, label: subAgent.description }
              : null;
          setFound((all) => ({ ...all, [handle]: named }));
        },
        // It stays unnamed.
        () => {},
      );
    }
  }, [loader, missing]);

  const shells = useTopic(
    topics,
    TERMINALS,
    needs.terminals ? { checkout } : null,
  ).value;
  // A side thread's are its main thread's.
  const owner = (threadId && known?.byId.get(threadId)?.mainThreadId) || null;
  const background = useTopic(
    topics,
    BACKGROUND_TERMINALS,
    needs.terminals && threadId ? { threadId: owner ?? threadId } : null,
  ).value;
  const actions = useTopic(
    topics,
    ACTIONS,
    needs.terminals ? checkout : null,
  ).value;

  // Read again when the folders asked about change, not on each keystroke.
  const [listed, setListed] = useState<Record<string, FolderEntry[]>>({});
  const folders = JSON.stringify([checkout, needs.folders]);
  useEffect(() => {
    const [of, paths] = JSON.parse(folders) as [CheckoutRef, string[]];
    for (const path of paths) {
      readFolder(host, of, path).then(
        (entries) => {
          const key = JSON.stringify([of, path]);
          setListed((all) => ({ ...all, [key]: entries }));
        },
        // No such folder: what names it stays text.
        () => {},
      );
    }
  }, [host, folders]);

  return mentionResolver({
    thread: (handle) => {
      const row = rows[needs.threads.indexOf(handle)];
      return row
        ? { id: row.id, label: threadSourceLabel(row) }
        : found[handle];
    },
    shells,
    // A new thread has none.
    background: threadId ? background : [],
    actions,
    folder: (path) => listed[JSON.stringify([checkout, path])],
  });
}
