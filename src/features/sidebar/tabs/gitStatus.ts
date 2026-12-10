import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { qk } from "../../../data/keys";
import {
  api,
  type GitFileChange,
  type GitFileStatus,
  type GitStatus,
} from "../../../lib/tauriApi";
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

// How a row shows its change: a letter in a status-role tone (see
// `docs/design-guide.md`, Colour).
export type GitTone = "success" | "warning" | "error";

export interface GitMarker {
  letter: string;
  label: string;
  tone: GitTone;
}

const MARKERS: Record<
  GitFileChange,
  Omit<GitMarker, "label"> & { name: string }
> = {
  modified: { letter: "M", name: "Modified", tone: "warning" },
  added: { letter: "A", name: "Added", tone: "success" },
  untracked: { letter: "U", name: "Untracked", tone: "success" },
  deleted: { letter: "D", name: "Deleted", tone: "error" },
  renamed: { letter: "R", name: "Renamed", tone: "success" },
  conflicted: { letter: "C", name: "Conflicted", tone: "error" },
};

export function gitMarker(
  entry: Pick<GitFileStatus, "change" | "isStaged">,
): GitMarker {
  const { letter, name, tone } = MARKERS[entry.change];
  const staged =
    entry.isStaged && entry.change !== "added" && entry.change !== "renamed";
  return { letter, tone, label: staged ? `${name} (staged)` : name };
}

function parentOf(path: string): string | null {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut > 0 ? path.slice(0, cut) : null;
}

export interface GitStatusIndex {
  // The path's own change, or the untracked folder it is (or sits in).
  fileStatus(path: string): GitFileStatus | null;
  // Whether a folder holds any change, however deep — its marker in a
  // collapsed tree.
  folderHasChanges(path: string): boolean;
  // Ignored itself or inside an ignored folder.
  isIgnored(path: string): boolean;
}

const EMPTY_INDEX: GitStatusIndex = {
  fileStatus: () => null,
  folderHasChanges: () => false,
  isIgnored: () => false,
};

export function indexGitStatus(
  status: GitStatus | null | undefined,
): GitStatusIndex {
  if (!status) return EMPTY_INDEX;
  const byPath = new Map<string, GitFileStatus>();
  const untrackedDirs = new Map<string, GitFileStatus>();
  const changedFolders = new Set<string>();
  for (const file of status.files) {
    if (file.isDir) {
      untrackedDirs.set(file.path, file);
      changedFolders.add(file.path);
    } else {
      byPath.set(file.path, file);
    }
    for (let dir = parentOf(file.path); dir; dir = parentOf(dir)) {
      if (changedFolders.has(dir)) break;
      changedFolders.add(dir);
    }
  }
  const ignored = new Set<string>();
  const ignoredDirs = new Set<string>();
  for (const entry of status.ignored) {
    (entry.isDir ? ignoredDirs : ignored).add(entry.path);
  }
  return {
    fileStatus(path) {
      const own = byPath.get(path);
      if (own) return own;
      if (untrackedDirs.size === 0) return null;
      for (let dir: string | null = path; dir; dir = parentOf(dir)) {
        const found = untrackedDirs.get(dir);
        if (found) return found;
      }
      return null;
    },
    folderHasChanges: (path) => changedFolders.has(path),
    isIgnored(path) {
      if (ignored.has(path)) return true;
      for (let dir: string | null = path; dir; dir = parentOf(dir)) {
        if (ignoredDirs.has(dir)) return true;
      }
      return false;
    },
  };
}

// How long a burst of changes waits before the status refreshes, and the
// most often it can (a build writing files keeps the watcher busy).
const REFRESH_DELAY_MS = 500;

// Keeps every cached git status and diff fresh, mounted once at the app's top level
// like `useFsChangeInvalidator`: a file change under the checkout
// (`fs://changed`, already debounced by the backend), a stage or commit in a
// worktree's git dir outside it (`git://status_changed`), `HEAD` moving
// (`git://branch_changed`), and any turn ending (`chat://generating`). Each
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
  useTauriEvent<{ active: boolean }>("chat://generating", ({ active }) => {
    if (!active) for (const checkout of cachedCheckouts()) schedule(checkout);
  });
}

export function isWithin(path: string, root: string): boolean {
  return (
    path === root ||
    (path.startsWith(root) &&
      (path[root.length] === "/" || path[root.length] === "\\"))
  );
}
