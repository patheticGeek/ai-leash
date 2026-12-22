import { requestMention } from "@ai-leash/core/text";
import type { DirEntryInfo } from "@ai-leash/core/types";
import {
  type GitStatusIndex,
  gitMarker,
  indexGitStatus,
} from "@ai-leash/core/workspace";
import {
  type FileEntry,
  FilesPanel,
  type NameOutcome,
} from "@ai-leash/ui/panels";
import { useToast } from "@ai-leash/ui/primitives";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { qk } from "../../../data/keys";
import { baseName, isSameOrUnder, rebasePath } from "../../../lib/rebasePath";
import { api, FS_EXISTS_ERROR } from "../../../lib/tauriApi";
import { useActiveCheckoutPath } from "../../../lib/useActiveCheckoutPath";
import { withCleanup } from "../../../lib/withCleanup";
import { useAppStore } from "../../../store";
import { useGitStatus } from "./gitStatus";
import { useFsDir } from "./useFsDir";

function relativePath(checkoutPath: string, path: string): string {
  return path.startsWith(checkoutPath)
    ? path
        .slice(checkoutPath.length)
        .replace(/^[/\\]/, "")
        .replace(/\\/g, "/")
    : path;
}

function relativeDir(checkoutPath: string, path: string): string {
  const rel = path.startsWith(checkoutPath)
    ? path.slice(checkoutPath.length).replace(/^[/\\]/, "")
    : path;
  const cut = Math.max(rel.lastIndexOf("/"), rel.lastIndexOf("\\"));
  return cut > 0 ? rel.slice(0, cut) : "";
}

// How a row's name and icon are tinted: a changed file (or untracked
// folder) in its change's tone, an ignored path greyed out ("disabled").
function entryTone(git: GitStatusIndex, path: string): FileEntry["tone"] {
  if (git.isIgnored(path)) return "disabled";
  const status = git.fileStatus(path);
  if (status) return gitMarker(status).tone;
  // A folder holding changes takes the same tone; it has no marker, its
  // tinted name and icon say so.
  return git.folderTone(path) ?? undefined;
}

const without = (paths: ReadonlySet<string>, path: string) =>
  new Set([...paths].filter((p) => p !== path));

function Files({ checkoutPath }: { checkoutPath: string }) {
  const openFile = useAppStore((s) => s.openFile);
  const activePath = useAppStore((s) => s.activePath);
  const followMovedPath = useAppStore((s) => s.followMovedPath);
  const handleDeletedPath = useAppStore((s) => s.handleDeletedPath);
  const queryClient = useQueryClient();
  const showToast = useToast();

  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  // Folders opened at least once — their listings stay loaded (and kept
  // fresh by `useFsChangeInvalidator`) while they're collapsed again.
  const [opened, setOpened] = useState<string[]>([]);
  // A move or rename onto a name that's taken, waiting for an answer.
  const [pendingReplace, setPendingReplace] = useState<
    | { kind: "move"; path: string; dest: string }
    | { kind: "rename"; path: string; name: string }
    | null
  >(null);
  const [isReplacing, setIsReplacing] = useState(false);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query.trim()), 150);
    return () => clearTimeout(id);
  }, [query]);

  function fail(action: string, e: unknown) {
    showToast({ type: "error", body: `Couldn't ${action}: ${String(e)}` });
  }

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: qk.fsDirs });
    void queryClient.invalidateQueries({
      queryKey: qk.gitStatus(checkoutPath),
    });
  }

  function afterMove(from: string, to: string) {
    const follow = (p: string) => rebasePath(p, from, to) ?? p;
    followMovedPath(from, to);
    setOpened((prev) => prev.map(follow));
    setExpanded((prev) => new Set([...prev].map(follow)));
    refresh();
  }

  function canReplace(target: string): boolean {
    const hasUnsaved = useAppStore
      .getState()
      .openFiles.some((file) => file.dirty && isSameOrUnder(file.path, target));
    if (hasUnsaved) {
      fail(
        "replace",
        "The destination has unsaved changes. Save or close it first.",
      );
    }
    return !hasUnsaved;
  }

  async function rename(
    path: string,
    name: string,
    replace = false,
  ): Promise<NameOutcome> {
    const target = `${path.slice(0, path.length - baseName(path).length)}${name}`;
    if (replace && !canReplace(target)) return { isDone: false };
    try {
      const newPath = await api.renamePath(checkoutPath, path, name, replace);
      if (replace) handleDeletedPath(target);
      afterMove(path, newPath);
      return { isDone: true, path: newPath };
    } catch (e) {
      if (String(e).startsWith(FS_EXISTS_ERROR) && !replace) {
        setPendingReplace({ kind: "rename", path, name });
        return { isDone: true };
      }
      fail("rename", e);
      return { isDone: false };
    }
  }

  async function create(
    parent: string,
    isDir: boolean,
    name: string,
  ): Promise<NameOutcome> {
    const make = isDir ? api.createDir : api.createFile;
    let path: string;
    try {
      path = await make(checkoutPath, parent, name);
    } catch (e) {
      fail(isDir ? "create the folder" : "create the file", e);
      return { isDone: false };
    }
    refresh();
    if (!isDir) void openFile(path, baseName(path));
    return { isDone: true, path };
  }

  async function move(path: string, dest: string, replace = false) {
    const separator = dest.includes("\\") && !dest.includes("/") ? "\\" : "/";
    const target = `${dest}${dest.endsWith("/") || dest.endsWith("\\") ? "" : separator}${baseName(path)}`;
    if (replace && !canReplace(target)) return;
    try {
      const newPath = await api.movePath(checkoutPath, path, dest, replace);
      if (replace) handleDeletedPath(target);
      afterMove(path, newPath);
    } catch (e) {
      if (String(e).startsWith(FS_EXISTS_ERROR) && !replace) {
        setPendingReplace({ kind: "move", path, dest });
      } else {
        fail("move", e);
      }
    }
  }

  async function confirmReplace() {
    const pending = pendingReplace;
    if (!pending || isReplacing) return;
    setIsReplacing(true);
    await withCleanup(
      async () => {
        if (pending.kind === "move") {
          await move(pending.path, pending.dest, true);
        } else {
          await rename(pending.path, pending.name, true);
        }
      },
      () => {
        setIsReplacing(false);
        setPendingReplace(null);
      },
    );
  }

  async function trash(path: string) {
    try {
      await api.deletePaths(checkoutPath, [path]);
      handleDeletedPath(path);
      refresh();
    } catch (e) {
      fail("delete", e);
    }
  }

  const { data: rootEntries } = useFsDir(checkoutPath);
  const listings = useQueries({
    queries: opened.map((path) => ({
      queryKey: qk.fsDir(checkoutPath, path),
      queryFn: () => api.listDir(checkoutPath, path),
    })),
  });
  const loaded = new Map<string, DirEntryInfo[]>();
  opened.forEach((path, i) => {
    const data = listings[i]?.data;
    if (data) loaded.set(path, data);
  });

  const { data: gitStatus } = useGitStatus(checkoutPath);
  const git = indexGitStatus(gitStatus);

  const search = useQuery({
    queryKey: qk.fileSearch(checkoutPath, debounced),
    queryFn: () => api.searchFiles(checkoutPath, debounced),
    enabled: debounced !== "",
  });

  function toEntry(entry: DirEntryInfo): FileEntry {
    const status = git.fileStatus(entry.path);
    return {
      path: entry.path,
      name: entry.name,
      mentionPath: `${relativePath(checkoutPath, entry.path)}${entry.isDir ? "/" : ""}`,
      isDir: entry.isDir,
      canOpen: entry.canOpen,
      tone: entryTone(git, entry.path),
      marker: status ? gitMarker(status) : undefined,
      children: entry.isDir ? loaded.get(entry.path)?.map(toEntry) : undefined,
    };
  }

  return (
    <FilesPanel
      rootPath={checkoutPath}
      entries={(rootEntries ?? []).map(toEntry)}
      expandedPaths={expanded}
      onExpandedChange={(path, isExpanded) => {
        setExpanded((prev) =>
          isExpanded ? new Set(prev).add(path) : without(prev, path),
        );
        if (isExpanded) {
          setOpened((prev) => (prev.includes(path) ? prev : [...prev, path]));
        }
      }}
      activePath={activePath}
      query={query}
      onQueryChange={(next) => {
        setQuery(next);
        // Cleared: back to the tree at once.
        if (next === "") setDebounced("");
      }}
      matches={
        debounced === ""
          ? null
          : search.isPending
            ? "pending"
            : {
                query: debounced,
                files: (search.data ?? []).map((entry) => ({
                  ...toEntry(entry),
                  folder: relativeDir(checkoutPath, entry.path),
                })),
              }
      }
      onOpen={(entry) => void openFile(entry.path, entry.name)}
      onMention={(entry) => requestMention(entry.mentionPath)}
      onReveal={(entry) =>
        void api
          .revealCheckoutEntry(checkoutPath, entry.path)
          .catch((e) => fail("open the containing folder", e))
      }
      onRevealRoot={() =>
        void api
          .openCheckoutFolder(checkoutPath)
          .catch((e) => fail("open the folder", e))
      }
      onCreate={create}
      onRename={(entry, name) => rename(entry.path, name)}
      onMove={(path, folder) => void move(path, folder)}
      onTrash={(path) => void trash(path)}
      replaceName={
        pendingReplace &&
        (pendingReplace.kind === "rename"
          ? pendingReplace.name
          : baseName(pendingReplace.path))
      }
      isReplacing={isReplacing}
      onReplace={() => void confirmReplace()}
      onCancelReplace={() => setPendingReplace(null)}
    />
  );
}

// The side panel's Files tab, in `FilesPanel`. The tree follows whichever
// checkout the focused thread is pinned to (primary or worktree), not
// just whichever project is globally "open" — see `commands.rs`'s `list_dir`
// doc comment. Search matches paths across the whole checkout
// (`search_files`), not just the folders opened so far. Rows carry their git
// status (`gitStatus.ts`).
export default function FileTree() {
  const checkoutPath = useActiveCheckoutPath();
  // Keyed so a different checkout starts with every folder shut.
  return checkoutPath ? (
    <Files key={checkoutPath} checkoutPath={checkoutPath} />
  ) : null;
}
