import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { qk } from "../data/keys";
import { useProjects } from "../data/projects";
import { useThreads } from "../data/threads";
import { api } from "./tauriApi";
import { useTauriEvent } from "./useTauriEvent";

// Live current branch for `path` — never trusted from a stored value (what's
// checked out at a path can change from outside the app: a manual
// `git checkout`, a rebase, another tool), so this fetches fresh on mount
// and again on every `git://branch_changed` event for this exact path. See
// `git.rs`'s module doc and `watch_git_branch` for the backend half. Backed
// by `useQuery` so every caller watching the same path (nav panel rows,
// `CheckoutBar`) shares one cache entry, and `useTauriEvent` so they share
// one real `listen()` registration. `null` (a thread with no project, which
// has no checkout of its own) has no branch.
export function useCurrentGitBranch(path: string | null): string | null {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (path !== null) api.watchGitBranch(path).catch(() => {});
  }, [path]);

  useTauriEvent<string>("git://branch_changed", (changedPath) => {
    if (path !== null && changedPath === path) {
      queryClient.invalidateQueries({ queryKey: qk.gitBranch(path) });
    }
  });

  const query = useQuery({
    queryKey: qk.gitBranch(path ?? ""),
    queryFn: () => (path === null ? null : api.getCurrentGitBranch(path)),
    enabled: path !== null,
  });

  return query.data ?? null;
}

// Starts the backend `HEAD` watcher for every checkout the app knows about —
// each project, and each thread's worktree —
// not just the ones with a branch label currently mounted. Otherwise a
// project only starts being watched once its row/`CheckoutBar` renders, and
// any switch made before then is missed until the next 30s-stale refetch.
// `watchGitBranch` is a no-op for a path already watched, so re-running this
// as the set grows is cheap. Mount once, near the app root.
export function useGitBranchWatchers() {
  const projects = useProjects();
  const threads = useThreads();

  // As text, since the threads change far more often than their folders do.
  const paths = [
    ...new Set([
      ...projects.map((p) => p.rootPath),
      ...threads.flatMap((t) => t.worktreePath ?? []),
    ]),
  ].join("\n");

  useEffect(() => {
    for (const path of paths.split("\n")) {
      // Not a git repo (yet), or gone: nothing to watch.
      if (path) api.watchGitBranch(path).catch(() => {});
    }
  }, [paths]);
}
