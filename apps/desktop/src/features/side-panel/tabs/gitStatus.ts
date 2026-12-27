import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { qk } from "../../../data/keys";
import { listenToThreads } from "../../../data/threads";
import { api } from "../../../lib/tauriApi";
import { useTauriEvent } from "../../../lib/useTauriEvent";

// The Files tab's git status (`git_status.rs`): one `git status` per
// refresh for the whole checkout, looked up per row here. `null` data means
// the checkout isn't a git repo, so the tree shows no markers.
export function useGitStatus(checkoutPath: string) {
  return useQuery({
    queryKey: qk.gitStatus(checkoutPath),
    queryFn: () => api.gitStatus(checkoutPath),
  });
}

// How long a burst of changes waits before the status refreshes, and the
// most often it can (a build writing files keeps the watcher busy).
const REFRESH_DELAY_MS = 500;

// Keeps every cached git status and diff fresh, mounted once at the app's top level
// like `useFsChangeInvalidator`: a file change under the checkout
// (`fs://changed`, already debounced by the backend), a stage or commit in a
// worktree's git dir outside it (`git://status_changed`), `HEAD` moving
// (`git://branch_changed`), and any turn ending (its thread's row). Each
// checkout's refresh is throttled to one per `REFRESH_DELAY_MS`, trailing,
// so the last change in a burst is always picked up.
export function useGitStatusInvalidator() {
  const queryClient = useQueryClient();
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const id of pending.values()) clearTimeout(id);
      pending.clear();
    };
  }, []);

  function schedule(checkoutPath: string) {
    const pending = timers.current;
    if (pending.has(checkoutPath)) return;
    pending.set(
      checkoutPath,
      setTimeout(() => {
        pending.delete(checkoutPath);
        void queryClient.invalidateQueries({
          queryKey: qk.gitStatus(checkoutPath),
        });
        void queryClient.invalidateQueries({
          queryKey: qk.gitDiffsOf(checkoutPath),
        });
      }, REFRESH_DELAY_MS),
    );
  }

  // Checkouts with a git status or diff cached (the Files or Diff tab).
  function cachedCheckouts(): string[] {
    const cache = queryClient.getQueryCache();
    const keys = [
      ...cache.findAll({ queryKey: qk.gitStatuses }),
      ...cache.findAll({ queryKey: qk.gitDiffs }),
    ].map((q) => q.queryKey[1] as string);
    return [...new Set(keys)];
  }

  useTauriEvent<string[]>("fs://changed", (changedDirs) => {
    for (const checkout of cachedCheckouts()) {
      if (changedDirs.some((dir) => isWithin(dir, checkout))) {
        schedule(checkout);
      }
    }
  });
  useTauriEvent<string>("git://status_changed", schedule);
  useTauriEvent<string>("git://branch_changed", (path) => {
    if (cachedCheckouts().includes(path)) schedule(path);
  });
  const refreshAll = useRef(() => {});
  useEffect(() => {
    refreshAll.current = () => cachedCheckouts().forEach(schedule);
  });
  useEffect(
    () =>
      listenToThreads({
        onChanged: ({ runningSince }, before) => {
          const hasEnded =
            before?.runningSince !== undefined && runningSince === undefined;
          if (hasEnded) refreshAll.current();
        },
      }),
    [],
  );
}

export function isWithin(path: string, root: string): boolean {
  return (
    path === root ||
    (path.startsWith(root) &&
      (path[root.length] === "/" || path[root.length] === "\\"))
  );
}
