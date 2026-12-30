import {
  type QueryKey,
  queryOptions,
  skipToken,
  type UseQueryResult,
  useQueries,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { queryClient } from "../lib/queryClient";

// A topic that several places on screen show: they follow it once between them,
// for as long as one of them does, and what the host told last stays for the
// next.

/** What the host told last, and why it no longer tells if it can't. */
export interface Told<T> {
  value?: T;
  error?: unknown;
}

interface Source<P, T> {
  key: (params: P) => QueryKey;
  follow: (
    params: P,
    set: (value: T) => void,
    fail: (error: unknown) => void,
  ) => () => void;
}

const toldQuery = <T>(queryKey: QueryKey) =>
  queryOptions<Told<T>>({
    queryKey,
    queryFn: skipToken,
    gcTime: Number.POSITIVE_INFINITY,
  });

export interface Followed<P, T> {
  query: (params: P) => ReturnType<typeof toldQuery<T>>;
  /** Follows it until what this returns is called. */
  hold: (params: P) => () => void;
  /** Asks again, once it couldn't be told. */
  retry: (params: P) => void;
}

export function followed<P, T>({ key, follow }: Source<P, T>): Followed<P, T> {
  const held = new Map<string, { holders: number; stop: () => void }>();

  function start(params: P): () => void {
    const queryKey = key(params);
    return follow(
      params,
      (value) => queryClient.setQueryData<Told<T>>(queryKey, { value }),
      (error) => {
        console.error(error);
        queryClient.setQueryData<Told<T>>(queryKey, (told) => ({
          ...told,
          error,
        }));
      },
    );
  }

  return {
    query: (params) => toldQuery<T>(key(params)),
    hold(params) {
      const id = JSON.stringify(params);
      const entry = held.get(id) ?? { holders: 0, stop: () => {} };
      entry.holders++;
      if (!held.has(id)) {
        held.set(id, entry);
        entry.stop = start(params);
      }
      return () => {
        entry.holders--;
        // Another may be about to show it, as on a switch between threads.
        queueMicrotask(() => {
          if (entry.holders > 0 || held.get(id) !== entry) return;
          held.delete(id);
          entry.stop();
        });
      };
    },
    retry(params) {
      const entry = held.get(JSON.stringify(params));
      if (!entry) return;
      entry.stop();
      queryClient.setQueryData<Told<T>>(key(params), {});
      entry.stop = start(params);
    },
  };
}

const NOTHING = {};
const combine = <T>(results: UseQueryResult<Told<T>>[]): Told<T>[] =>
  results.map(({ data }) => data ?? NOTHING);

/** What's told of each of these, followed while they're shown. */
export function useFollowed<P, T>(
  topic: Followed<P, T>,
  all: readonly P[],
): Told<T>[] {
  const shown = JSON.stringify(all);
  useEffect(() => {
    const releases = (JSON.parse(shown) as P[]).map(topic.hold);
    return () => {
      for (const release of releases) release();
    };
  }, [topic, shown]);
  return useQueries({
    queries: all.map(topic.query),
    combine: combine<T>,
  });
}
