import { everyPage } from "@ai-leash/core/host";
import type {
  CheckoutRef,
  FileText,
  FolderEntry,
  FoundFile,
  MoveFileResult,
} from "@ai-leash/core/types";
import { indexGitStatus } from "@ai-leash/core/workspace";
import { queryOptions } from "@tanstack/react-query";
import { host } from "../lib/host";
import { queryClient } from "../lib/queryClient";
import type { ShownCheckout } from "./checkouts";
import { qk } from "./keys";

// The files of a checkout. Threads that share one share what's read of it,
// which is read again as it changes while the checkout is on screen
// (`followCheckout`).

/** What's in a folder, by its path from the checkout on: "" is the checkout. */
export const folderQuery = ({ ref, path }: ShownCheckout, folder: string) =>
  queryOptions<FolderEntry[]>({
    queryKey: qk.folder(path, folder),
    queryFn: async () => {
      const pages = await everyPage((cursor) =>
        host.request("files.list", {
          checkout: ref,
          path: folder || undefined,
          cursor,
        }),
      );
      return pages.flatMap((page) => page.entries);
    },
  });

/** The files whose path has every word of `query`. */
export const searchQuery = ({ ref, path }: ShownCheckout, query: string) =>
  queryOptions<FoundFile[]>({
    queryKey: qk.fileSearch(path, query),
    queryFn: async () => {
      const params = { checkout: ref, query };
      return (await host.request("files.search", params)).files;
    },
  });

/** What git says of the files, to look up by path (`indexGitStatus`). Nothing
 * outside a repository. */
export const changesQuery = ({ ref, path }: ShownCheckout) =>
  queryOptions({
    queryKey: qk.changes(path),
    queryFn: async () => {
      const pages = await everyPage((cursor) =>
        host.request("files.changes", { checkout: ref, cursor }),
      );
      return indexGitStatus(pages.flatMap((page) => page.files));
    },
  });

// As many as it had at first, each as it was by then: a file that's written all
// the time would otherwise never be done.
async function readPages(
  checkout: CheckoutRef,
  path: string,
): Promise<[FileText, ...FileText[]]> {
  const read = (page: number) =>
    host.request("files.text", { checkout, path, page });
  const first = await read(0);
  const pages: [FileText, ...FileText[]] = [first];
  while (pages.length < first.pageCount) {
    const next = await read(pages.length);
    // The file has become shorter: that's one it had before.
    if (next.page < pages.length) break;
    pages.push(next);
  }
  return pages;
}

export interface ReadText extends Pick<FileText, "text" | "path" | "version"> {
  // It was written while it was read, so this is out of date, and may be some of
  // one version and some of another. `version` is the one it began with, so that
  // it can't be saved over the file by mistake.
  isStale?: boolean;
}

/** A file's text, with what the host calls the file (`path`) and this version
 * of it, or null if it isn't text. */
export async function readText(
  checkout: CheckoutRef,
  path: string,
): Promise<ReadText | null> {
  const pages = await readPages(checkout, path);
  const [{ path: hostPath, version, pageCount, isNotText }] = pages;
  if (isNotText) return null;
  // It's for an editor, which would save it like that.
  if (pages.some((page) => page.isCut)) {
    throw new Error("A line in it is too long to open here.");
  }
  const isWhole =
    pages.length >= pageCount &&
    pages.every((page) => page.version === version);
  return {
    text: pages.map((page) => page.text).join(""),
    path: hostPath,
    version,
    isStale: !isWhole || undefined,
  };
}

// A file or folder that goes elsewhere, or gets another name.
export type FileMove = { path: string } & (
  | { type: "move"; folder: string }
  | { type: "rename"; name: string }
);

/** Moves or renames one. What's there already makes way for it only as
 * `confirmedPath`, which is what `taken` said. */
export function moveFile(
  checkout: CheckoutRef,
  move: FileMove,
  confirmedPath?: string,
): Promise<MoveFileResult> {
  const { path } = move;
  const params = { checkout, path, confirmedPath };
  return move.type === "move"
    ? host.request("files.move", { ...params, folder: move.folder })
    : host.request("files.rename", { ...params, name: move.name });
}

/** Has the tree and its markers read again at once after a change made here. */
export function filesChangedHere({ path }: ShownCheckout): void {
  void queryClient.invalidateQueries({ queryKey: qk.folders(path) });
  void queryClient.invalidateQueries({ queryKey: qk.git(path) });
}
