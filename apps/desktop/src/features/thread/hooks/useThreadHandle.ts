import { useSubAgentByHandle } from "@/data/subAgents";
import { useThreads, useThreadsLoaded } from "@/data/threads";
import { threadIdsForHandle } from "@/lib/threadMentionTokens";
import { useAppStore } from "@/store";

// The full id of the thread an agent reply's `@thread:<handle>` names, as the
// backend resolves a handle (`messaging::readable`): a listed thread (any
// project's, or a side thread open in a tab) whose id starts with it, else a
// sub-agent's (`useSubAgentByHandle`, asked only once the list has loaded
// without a match). `null` when nothing matches or more than one thread does,
// so the token stays as written; `undefined` while that's still unknown.
export function useThreadHandle(handle: string): string | null | undefined {
  const threads = useThreads();
  const isLoaded = useThreadsLoaded();
  const threadTabs = useAppStore((s) => s.threadTabs);
  const panelTabs = useAppStore((s) => s.panelTabs);
  const sideThreads = [...threadTabs, ...panelTabs].flatMap((t) =>
    t.kind === "sidethread" && t.sideThreadId ? [t.sideThreadId] : [],
  );
  const matches = threadIdsForHandle(handle, [
    ...threads.map((c) => c.id),
    ...sideThreads,
  ]);
  const subAgent = useSubAgentByHandle(
    handle,
    isLoaded && matches.length === 0,
  );
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) return null;
  if (!isLoaded || subAgent === undefined) return undefined;
  return subAgent?.subThreadId ?? null;
}
