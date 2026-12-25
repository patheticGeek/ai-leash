import type { DoneBefore, RemoteThread } from "@ai-leash/core/remote";
import { useEffect, useState } from "react";
import { messageOf } from "./errors";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink } from "./link/hostLink";

interface Held {
  computerId: string;
  /** What was asked for, and what the computer had said of all of them. */
  what: string;
  version: string;
  threads: RemoteThread[];
  before: DoneBefore | undefined;
}

const NONE: RemoteThread[] = [];

/** The computer's done threads, a page at a time, the latest first. Read again
 * once anything about them is different; what there was stays until then, also
 * when it was for another `query` or filter. */
export function useDoneThreads(
  host: ThreadHost,
  { id: computerId, phase, done }: ComputerLink,
  {
    isOn,
    first,
    query,
    withoutTasks = false,
  }: {
    /** Whether they're looked at. */
    isOn: boolean;
    /** How many to begin with, and `loadMore` gets the next page. Without it,
     * every one there is. */
    first?: number;
    query?: string;
    withoutTasks?: boolean;
  },
) {
  const what = JSON.stringify([computerId, query, withoutTasks]);
  const [held, setHeld] = useState<Held | null>(null);
  // How many are wanted by now.
  const [goal, setGoal] = useState({ what, count: 0 });
  const [failed, setFailed] = useState<{ ask: string; why: string } | null>(
    null,
  );
  const [attempt, setAttempt] = useState(0);

  const known = held?.what === what ? held : null;
  const isCurrent = known !== null && known.version === done?.version;
  const wanted =
    first === undefined
      ? Number.POSITIVE_INFINITY
      : Math.max(first, goal.what === what ? goal.count : 0);

  // The page that's missing, if one is.
  let page: { before?: DoneBefore; limit?: number } | null = null;
  if (isOn && phase === "connected" && done && done.count > 0) {
    if (!isCurrent) {
      page =
        first === undefined
          ? {}
          : { limit: Math.max(first, known?.threads.length ?? 0) };
    } else if (known.before && known.threads.length < wanted) {
      page = { before: known.before };
    }
  }
  const ask = page && JSON.stringify([page, what, done?.version]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `ask` has all of `page`, and `attempt` asks once more
  useEffect(() => {
    if (!ask || !page || !done) return;
    let isStale = false;
    const { before } = page;
    host
      .loadDone({
        ...page,
        ...(query === undefined ? {} : { query }),
        ...(withoutTasks ? { withoutTasks } : {}),
      })
      .then(
        (result) => {
          if (isStale) return;
          setFailed(null);
          // Read again, it's as many as there were, however few came at once.
          if (known && !before) {
            setGoal({
              what,
              count: Math.max(goal.count, known.threads.length),
            });
          }
          setHeld({
            computerId,
            what,
            version: done.version,
            threads:
              before && known
                ? [...known.threads, ...result.threads]
                : result.threads,
            before: result.before,
          });
        },
        (e) => {
          if (!isStale) setFailed({ ask, why: messageOf(e) });
        },
      );
    return () => {
      isStale = true;
    };
  }, [host, ask, attempt]);

  const error = failed && failed.ask === ask ? failed.why : null;
  const isHeld = held?.computerId === computerId && done && done.count > 0;
  return {
    threads: isHeld ? held.threads : NONE,
    hasMore: known?.before !== undefined,
    isLoading: ask !== null && error === null,
    error,
    loadMore: () => {
      if (error !== null) {
        setFailed(null);
        setAttempt((n) => n + 1);
      } else if (known) setGoal({ what, count: known.threads.length + 1 });
    },
  };
}
