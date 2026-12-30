import { PROJECTS, THREADS, useTopic } from "@ai-leash/client/topics";
import { type Lists, pushedLists, supports } from "@ai-leash/core/remote";
import type { DoneCount } from "@ai-leash/core/types";
import { type KnownThreads, listedThreads } from "@ai-leash/core/workspace";
import { useEffect, useMemo, useState } from "react";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";
import type { KeptLists } from "./link/kept";

export interface ComputerLists {
  /** For a list: no side threads, which are under their main one's Tools. */
  listed: Lists;
  /** With every thread the computer told of. */
  all: Lists;
  /** Null cursor: all of them are loaded. */
  done: DoneCount & Pick<KnownThreads, "nextCursor">;
  /** Another number once the computer told of them all from the start: what it
   * was asked for since may not be there any more. */
  toldAt: number;
  /** Why the computer doesn't tell of them, while it's connected and doesn't. */
  error: string | null;
  /** Asks it for what it couldn't tell. */
  retry: () => void;
}

const NO_DONE = { count: 0, taskCount: 0, nextCursor: null };

/** A computer's projects and threads. Until it has told of them, and from one
 * that can't, they're what the phone's notifications are made of. Without a
 * connection or those, they're as the phone last kept them. */
export function useLists(
  { topics, kept }: ComputerHost,
  computer: ComputerLink,
): ComputerLists {
  const canFollow =
    supports(computer, "threads") && supports(computer, "projects");
  const params = canFollow ? {} : null;
  const threads = useTopic(topics, THREADS, params);
  const told = useTopic(topics, PROJECTS, params);
  const { value: known } = threads;
  const { value: projects } = told;
  const failed = threads.error ?? told.error;
  const error =
    computer.phase === "connected" ? (failed?.message ?? null) : null;
  const [saved, setSaved] = useState<KeptLists | null>(null);
  useEffect(() => {
    let isCurrent = true;
    kept?.lists.read().then((read) => {
      // What was told meanwhile is newer.
      if (isCurrent) setSaved((told) => told ?? read);
    });
    return () => {
      isCurrent = false;
    };
  }, [kept]);
  useEffect(() => {
    if (!known || !projects) return;
    const told = {
      listed: { projects, threads: listedThreads(known) },
      all: { projects, threads: [...known.byId.values()] },
    };
    kept?.lists.write(told);
    setSaved(told);
  }, [kept, known, projects]);
  return useMemo(() => {
    const retry = () => {
      if (topics.read(THREADS, {}).error) topics.retry(THREADS, {});
      if (topics.read(PROJECTS, {}).error) topics.retry(PROJECTS, {});
    };
    if (!known || !projects) {
      const pushed = pushedLists(computer);
      const isBare =
        computer.phase !== "connected" &&
        pushed.projects.length === 0 &&
        pushed.threads.length === 0;
      return {
        ...(isBare && saved ? saved : { listed: pushed, all: pushed }),
        done: NO_DONE,
        toldAt: 0,
        error,
        retry,
      };
    }
    return {
      listed: { projects, threads: listedThreads(known) },
      all: { projects, threads: [...known.byId.values()] },
      done: { ...known.done, nextCursor: known.nextCursor },
      toldAt: known.allToldAt,
      error,
      retry,
    };
  }, [known, projects, computer, topics, error, saved]);
}
