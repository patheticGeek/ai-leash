import { BOARDS, useTopic } from "@ai-leash/client/topics";
import { supports } from "@ai-leash/core/remote";
import type { ThreadSearch } from "@ai-leash/ui/mobile";
import { useEffect, useState } from "react";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";
import type { ComputerLists } from "./useLists";

/** Before a word that's still being typed is searched for. */
const REST_MS = 200;

const NONE: ReadonlySet<string> = new Set();

/** What's searched for among the computer's threads. It's only asked for the
 * done ones that aren't loaded: the phone has the others. */
export function useThreadSearch(
  { loader, topics }: ComputerHost,
  current: ComputerLink,
  { all, done, toldAt }: ComputerLists,
  isOpen: boolean,
): ThreadSearch {
  const [query, setQuery] = useState("");
  // Search finds a project's board too, of those that have tasks.
  const boards = useTopic(
    topics,
    BOARDS,
    isOpen && supports(current, "boards") ? {} : null,
  ).value;
  const [answer, setAnswer] = useState({ to: "", ids: NONE, isFailed: false });
  const words = query.trim();
  const isMissing = isOpen && words !== "" && done.nextCursor !== null;
  const isOn =
    isMissing &&
    current.phase === "connected" &&
    supports(current, "threads.search");

  // biome-ignore lint/correctness/useExhaustiveDependencies: once more after a new connection (`toldAt`)
  useEffect(() => {
    if (!isOn) return;
    let isStale = false;
    const timer = setTimeout(async () => {
      const ids = await loader.search(words).catch(() => null);
      if (isStale) return;
      setAnswer({
        to: words,
        ids: ids ? new Set(ids) : NONE,
        isFailed: ids === null,
      });
    }, REST_MS);
    return () => {
      isStale = true;
      clearTimeout(timer);
    };
  }, [loader, isOn, words, toldAt]);

  const isAnswered = answer.to === words;
  return {
    query,
    onQueryChange: setQuery,
    // Those of the word before stay until then.
    found: isMissing ? all.threads.filter((t) => answer.ids.has(t.id)) : [],
    withTasks: (boards ?? [])
      .filter((b) => b.backlog + b.todo + b.inProgress + b.review + b.done)
      .map((b) => b.projectId),
    isLoading: isOn && !isAnswered,
    note:
      isMissing && (!isOn || (isAnswered && answer.isFailed))
        ? "Not all done threads could be searched."
        : undefined,
  };
}
