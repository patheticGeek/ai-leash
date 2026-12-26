import { useFoundThread, useIdsForHandle } from "@/data/threads";

// The full id of the thread an agent reply's `@thread:<handle>` names, as the
// backend resolves a handle (`messaging::readable`): a known thread (any
// project's, or a side thread) whose id starts with it, else what the host
// finds, a sub-agent or a thread done long ago. `null` when nothing matches or
// more than one thread does, so the token stays as written; `undefined` while
// that's still unknown.
export function useThreadHandle(handle: string): string | null | undefined {
  const matches = useIdsForHandle(handle);
  const found = useFoundThread(matches.length === 0 ? handle : null);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) return null;
  if (found === undefined) return undefined;
  return found.thread?.id ?? found.subAgent?.id ?? null;
}
