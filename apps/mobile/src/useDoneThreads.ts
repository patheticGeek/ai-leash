import type { Thread } from "@ai-leash/core/types";
import { isTaskThread } from "@ai-leash/core/workspace";
import {
  type DonePages,
  type ThreadsView,
  VISIBLE_DONE,
} from "@ai-leash/ui/mobile";
import { useEffect, useState } from "react";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";
import type { ComputerLists } from "./useLists";

/** The pages of the computer's done threads. A few to begin with, once they're
 * looked at, then as many as were asked for: also after a new connection, whose
 * list begins with the first page again. */
export function useDoneThreads(
  { loader }: ComputerHost,
  { phase }: ComputerLink,
  { listed, done, toldAt }: ComputerLists,
  { isOpen, view }: { isOpen: boolean; view: ThreadsView },
): DonePages {
  const withoutTasks = view.taskThreads === "hide";
  const isShown = (t: Thread) => !withoutTasks || !isTaskThread(t);
  const loaded = listed.threads.filter((t) => t.isDone && isShown(t)).length;
  const [wanted, setWanted] = useState(VISIBLE_DONE);
  const [error, setError] = useState<string | null>(null);

  const { nextCursor } = done;
  const hasMore = nextCursor !== null;
  const isOn = isOpen && phase === "connected" && hasMore;
  const isLoading = isOn && loaded < wanted && error === null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `nextCursor` and `toldAt` each say that there's another page to ask for
  useEffect(() => {
    if (!isLoading) return;
    let isStale = false;
    loader.loadDone(isShown).catch((e) => {
      if (!isStale) setError(explain(e));
    });
    return () => {
      isStale = true;
    };
  }, [loader, isLoading, nextCursor, toldAt, withoutTasks]);

  // It may well work over the next connection.
  // biome-ignore lint/correctness/useExhaustiveDependencies: with each one
  useEffect(() => setError(null), [toldAt]);

  return {
    count: done.count - (withoutTasks ? done.taskCount : 0),
    hasMore,
    isLoading,
    error,
    onLoadMore: () => {
      setError(null);
      setWanted(Math.max(wanted, loaded + 1));
    },
  };
}
