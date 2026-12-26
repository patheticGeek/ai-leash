import { requestMention } from "@ai-leash/core/text";
import type { FolderEntry } from "@ai-leash/core/types";
import { type GitStatusIndex, indexGitStatus } from "@ai-leash/core/workspace";
import {
  type FileEntry,
  FilesPanel,
  type NameOutcome,
} from "@ai-leash/ui/panels";
import { useToast } from "@ai-leash/ui/primitives";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { ShownCheckout } from "../../../data/checkouts";
import {
  changesQuery,
  type FileMove,
  filesChangedHere,
  folderQuery,
  moveFile,
  searchQuery,
} from "../../../data/files";
import { pathIn, wholePath } from "../../../lib/checkoutPaths";
import { host } from "../../../lib/host";
import {
  baseName,
  isSameOrUnder,
  parentDir,
  rebasePath,
} from "../../../lib/rebasePath";
import { api } from "../../../lib/tauriApi";
import { useActiveCheckout } from "../../../lib/useActiveCheckout";
import { withCleanup } from "../../../lib/withCleanup";
import { useAppStore } from "../../../store";

const NO_CHANGES = indexGitStatus([]);

// How a row's name and icon are tinted: a changed file (or untracked
// folder) in its change's tone, an ignored path greyed out ("disabled").
function entryTone(git: GitStatusIndex, path: string): FileEntry["tone"] {
  if (git.isIgnored(path)) return "disabled";
  const marker = git.marker(path);
  if (marker) return marker.tone;
  // A folder holding changes takes the same tone; it has no marker, its
  // tinted name and icon say so.
  return git.folderTone(path) ?? undefined;
}

// What the rows are made of: the folders that are loaded by their whole path,
// and what git says.
interface Tree {
  root: string;
  loaded: ReadonlyMap<string, readonly FolderEntry[]>;
  git: GitStatusIndex;
}

// `path` from the checkout on.
function rowOf(
  tree: Tree,
  path: string,
  { isDir = false, cannotOpen = false }: Omit<FolderEntry, "name">,
): FileEntry {
  const whole = wholePath(tree.root, path);
  return {
    path: whole,
    name: baseName(path),
    mentionPath: `${path}${isDir ? "/" : ""}`,
    isDir,
    canOpen: !cannotOpen,
    tone: entryTone(tree.git, path),
    marker: tree.git.marker(path) ?? undefined,
    children: isDir ? rowsOf(tree, path, tree.loaded.get(whole)) : undefined,
  };
}

function rowsOf(
  tree: Tree,
  folder: string,
  entries: readonly FolderEntry[] | undefined,
): FileEntry[] | undefined {
  return entries?.map((entry) =>
    rowOf(tree, folder ? `${folder}/${entry.name}` : entry.name, entry),
  );
}

const without = (paths: ReadonlySet<string>, path: string) =>
  new Set([...paths].filter((p) => p !== path));

// Rows go by their whole path, as the file tabs do.
function Files({ checkout }: { checkout: ShownCheckout }) {
  const { ref, path: checkoutPath } = checkout;
  const whole = (path: string) => wholePath(checkoutPath, path);
  const openFile = useAppStore((s) => s.openFile);
  const activePath = useAppStore((s) => s.activePath);
  const followMovedPath = useAppStore((s) => s.followMovedPath);
  const handleDeletedPath = useAppStore((s) => s.handleDeletedPath);
  const showToast = useToast();

  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  // Folders opened at least once — their listings stay loaded (and kept
  // fresh by `followCheckout`) while they're collapsed again.
  const [opened, setOpened] = useState<string[]>([]);
  // A move or rename onto a name that's taken, waiting for an answer.
  const [pendingReplace, setPendingReplace] = useState<{
    move: FileMove;
    // What has that name, as the host has it.
    takenPath: string;
  } | null>(null);
  const [isReplacing, setIsReplacing] = useState(false);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query.trim()), 150);
    return () => clearTimeout(id);
  }, [query]);

  function fail(action: string, e: unknown) {
    showToast({ type: "error", body: `Couldn't ${action}: ${String(e)}` });
  }

  function afterMove(from: string, to: string) {
    const follow = (p: string) => rebasePath(p, from, to) ?? p;
    followMovedPath(from, to);
    setOpened((prev) => prev.map(follow));
    setExpanded((prev) => new Set([...prev].map(follow)));
    filesChangedHere(checkout);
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

  // Done, too, once it waits for an answer about what's there already.
  async function relocate(
    move: FileMove,
    confirmedPath?: string,
  ): Promise<NameOutcome> {
    if (confirmedPath !== undefined && !canReplace(whole(confirmedPath))) {
      return { isDone: false };
    }
    try {
      const result = await moveFile(ref, move, confirmedPath);
      if (result.type === "taken") {
        setPendingReplace({ move, takenPath: result.path });
        return { isDone: true };
      }
      if (result.type !== "moved") return { isDone: false };
      const path = whole(result.path);
      if (confirmedPath !== undefined) handleDeletedPath(path);
      afterMove(move.path, path);
      return { isDone: true, path };
    } catch (e) {
      fail(move.type, e);
      return { isDone: false };
    }
  }

  async function create(
    parent: string,
    isDir: boolean,
    name: string,
  ): Promise<NameOutcome> {
    const method = isDir ? "files.create_folder" : "files.create";
    const folder = pathIn(checkoutPath, parent);
    let path: string;
    try {
      const created = await host.request(method, {
        checkout: ref,
        folder,
        name,
      });
      path = whole(created.path);
    } catch (e) {
      fail(isDir ? "create the folder" : "create the file", e);
      return { isDone: false };
    }
    filesChangedHere(checkout);
    if (!isDir) void openFile(path, baseName(path));
    return { isDone: true, path };
  }

  async function confirmReplace() {
    const pending = pendingReplace;
    if (!pending || isReplacing) return;
    setIsReplacing(true);
    await withCleanup(
      () => relocate(pending.move, pending.takenPath),
      () => {
        setIsReplacing(false);
        // Unless something else is there by now.
        setPendingReplace((now) => (now === pending ? null : now));
      },
    );
  }

  async function trash(path: string) {
    try {
      await host.request("files.delete", { checkout: ref, paths: [path] });
      handleDeletedPath(path);
      filesChangedHere(checkout);
    } catch (e) {
      fail("delete", e);
    }
  }

  const { data: rootEntries = [] } = useQuery(folderQuery(checkout, ""));
  const listings = useQueries({
    queries: opened.map((path) =>
      folderQuery(checkout, pathIn(checkoutPath, path)),
    ),
  });
  const loaded = new Map<string, FolderEntry[]>();
  opened.forEach((path, i) => {
    const data = listings[i]?.data;
    if (data) loaded.set(path, data);
  });

  const { data: git = NO_CHANGES } = useQuery(changesQuery(checkout));

  const tree: Tree = { root: checkoutPath, loaded, git };

  const search = useQuery({
    ...searchQuery(checkout, debounced),
    enabled: debounced !== "",
  });

  return (
    <FilesPanel
      rootPath={checkoutPath}
      entries={rowsOf(tree, "", rootEntries) ?? []}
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
                files: (search.data ?? []).map((file) => ({
                  ...rowOf(tree, file.path, file),
                  folder: parentDir(file.path),
                })),
              }
      }
      onOpen={(entry) => void openFile(entry.path, entry.name)}
      onMention={(entry) => requestMention(entry.mentionPath)}
      onReveal={(entry) =>
        void api
          .revealCheckoutEntry(ref, entry.path)
          .catch((e) => fail("open the containing folder", e))
      }
      onRevealRoot={() =>
        void api
          .openCheckoutFolder(ref)
          .catch((e) => fail("open the folder", e))
      }
      onCreate={create}
      onRename={({ path }, name) => relocate({ type: "rename", path, name })}
      onMove={(path, folder) =>
        void relocate({
          type: "move",
          path,
          folder: pathIn(checkoutPath, folder),
        })
      }
      onTrash={(path) => void trash(path)}
      replaceName={pendingReplace && baseName(pendingReplace.takenPath)}
      isReplacing={isReplacing}
      onReplace={() => void confirmReplace()}
      onCancelReplace={() => setPendingReplace(null)}
    />
  );
}

// The side panel's Files tab, in `FilesPanel`. The tree follows whichever
// checkout the focused thread is pinned to (primary or worktree), not
// just whichever project is globally "open". Search matches paths across the
// whole checkout, not just the folders opened so far. Rows carry what git says
// of them.
export default function FileTree() {
  const checkout = useActiveCheckout();
  // Keyed so a different checkout starts with every folder shut.
  return checkout ? <Files key={checkout.path} checkout={checkout} /> : null;
}
