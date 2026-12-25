import type { DirEntryInfo, GitStatus } from "@ai-leash/core/types";
import {
  gitMarker,
  gitTone,
  indexGitStatus,
  splitPath,
} from "@ai-leash/core/workspace";
import type { FilesTool } from "@ai-leash/ui/mobile";
import type { FileEntry, FileMatch } from "@ai-leash/ui/panels";
import { useCallback, useEffect, useRef, useState } from "react";
import { whyTooOld } from "./access";
import { messageOf } from "./errors";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink } from "./link/hostLink";
import { useAnswer } from "./useAnswer";
import { useCheckout } from "./useCheckout";
import { type CheckoutOf, replaceScreen } from "./useScreen";

/** Why this computer has no files for the phone. */
export const whyNoFiles = (computer: ComputerLink) =>
  whyTooOld(computer, "files", "see its files") ?? undefined;

const canAskFiles = (computer: ComputerLink) =>
  computer.features !== null &&
  computer.phase === "connected" &&
  !whyNoFiles(computer);

/** The Files row of a thread's or a board's Tools. */
export const filesTool = (
  computer: ComputerLink,
  of: CheckoutOf,
): FilesTool => ({
  cannotOpen: whyNoFiles(computer),
  // In the sheet's place: Back is to what's under it.
  onOpen: () => replaceScreen({ filesOf: of }),
});

/** What git says of a checkout's files, asked again with every connection and
 * whenever `version` is another. */
export function useChanges(
  { api }: ThreadHost,
  computer: ComputerLink,
  of: CheckoutOf,
  version: string,
) {
  const { files } = api;
  const checkout = useCheckout(of);
  const ask = useCallback(
    () => files.getChanges(checkout).then((status) => ({ status })),
    [files, checkout],
  );
  const { answer, reload } = useAnswer<{ status: GitStatus | null }>(
    JSON.stringify(checkout),
    canAskFiles(computer) ? ask : null,
    version,
  );
  return { git: indexGitStatus(answer?.status), reload };
}

/** A tree as it was left, for when Back leads to it again. */
interface Tree {
  /** By folder, "" for the checkout itself. */
  folders: Readonly<Record<string, readonly DirEntryInfo[]>>;
  expanded: ReadonlySet<string>;
  query: string;
  lastPath?: string;
}

const EMPTY: Tree = { folders: {}, expanded: new Set(), query: "" };

/** Of this run of the app. */
const trees = new Map<string, Tree>();

const treeKey = (computer: ComputerLink, of: CheckoutOf) =>
  JSON.stringify([computer.id, of]);

/** The tree begins at that file the next time it's looked at. */
export function rememberFile(
  computer: ComputerLink,
  of: CheckoutOf,
  path: string,
) {
  const key = treeKey(computer, of);
  trees.set(key, { ...(trees.get(key) ?? EMPTY), lastPath: path });
}

/** While one types, as on the desktop. */
const SEARCH_DELAY_MS = 150;

/** A checkout's files: the folders that were opened, read again with every
 * connection and whenever `version` is another. Key what uses it by the
 * checkout. */
export function useFiles(
  host: ThreadHost,
  computer: ComputerLink,
  of: CheckoutOf,
  version: string,
) {
  const { files } = host.api;
  const checkout = useCheckout(of);
  const key = treeKey(computer, of);
  const canAsk = canAskFiles(computer);
  const { git, reload: reloadChanges } = useChanges(
    host,
    computer,
    of,
    version,
  );
  const [tree, setTree] = useState<Tree>(() => trees.get(key) ?? EMPTY);
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const [loading, setLoading] = useState(0);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    trees.set(key, tree);
  }, [key, tree]);

  const load = useCallback(
    async (folder: string) => {
      setLoading((n) => n + 1);
      const why = await files.listFolder(checkout, folder || null).then(
        (entries) => {
          setTree((was) => ({
            ...was,
            folders: { ...was.folders, [folder]: entries },
          }));
          return null;
        },
        (e) => messageOf(e),
      );
      setErrors((was) => {
        const next = new Map(was);
        if (why === null) next.delete(folder);
        else next.set(folder, why);
        return next;
      });
      setLoading((n) => n - 1);
    },
    [files, checkout],
  );

  // Each once, until they're to be read again.
  const asked = useRef(new Set<string>());
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tries` and `version` ask again
  useEffect(() => {
    asked.current.clear();
  }, [canAsk, tries, version]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: as above
  useEffect(() => {
    if (!canAsk) return;
    for (const folder of ["", ...tree.expanded]) {
      if (asked.current.has(folder)) continue;
      asked.current.add(folder);
      void load(folder);
    }
  }, [canAsk, tries, version, tree.expanded, load]);

  const { query } = tree;
  const [wanted, setWanted] = useState(query.trim());
  useEffect(() => {
    const id = setTimeout(() => setWanted(query.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(id);
  }, [query]);
  const search = useCallback(
    () => files.search(checkout, wanted),
    [files, checkout, wanted],
  );
  const found = useAnswer(wanted, canAsk && wanted ? search : null, version);

  const toEntry = ({ path, name, isDir, canOpen }: DirEntryInfo): FileEntry => {
    const status = git.fileStatus(path);
    return {
      path,
      name,
      mentionPath: isDir ? `${path}/` : path,
      isDir,
      canOpen,
      tone: gitTone(git, path),
      marker: status ? gitMarker(status) : undefined,
      children: isDir ? tree.folders[path]?.map(toEntry) : undefined,
    };
  };
  const toMatch = (entry: DirEntryInfo): FileMatch => ({
    ...toEntry(entry),
    folder: splitPath("", entry.path).dir,
  });

  let matches:
    | "pending"
    | { error: string }
    | { query: string; files: FileMatch[] }
    | null = null;
  // Cleared, it's the tree again at once.
  if (query.trim()) {
    if (found.answer) {
      matches = { query: wanted, files: found.answer.map(toMatch) };
    } else {
      matches = found.error === null ? "pending" : { error: found.error };
    }
  }
  return {
    entries: tree.folders[""]?.map(toEntry),
    error: errors.get("") ?? null,
    folderErrors: errors,
    isReloading: loading > 0,
    onReload: () => {
      setTries((n) => n + 1);
      reloadChanges();
      if (wanted) found.reload();
    },
    expandedPaths: tree.expanded,
    onExpandedChange: (path: string, isExpanded: boolean) => {
      // Opened again, one that couldn't be read is asked for again.
      if (errors.has(path)) asked.current.delete(path);
      setTree((was) => {
        const expanded = new Set(was.expanded);
        if (isExpanded) expanded.add(path);
        else expanded.delete(path);
        return { ...was, expanded };
      });
    },
    query,
    onQueryChange: (next: string) =>
      setTree((was) => ({ ...was, query: next })),
    matches,
    lastPath: tree.lastPath,
  };
}
