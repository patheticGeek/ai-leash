// A checkout's files on the phone, to look at: what the `files.…` methods
// (`rpc.ts`) take and give. `crates/protocol/src/files.rs` mirrors it, under
// the same rules as `messages.ts`.
//
// All of them take only Read, but with that, a file that git ignores is listed
// and not opened: `files.text` and `files.bytes` answer `not_allowed`, and take
// Read & write. Paths are relative to the checkout: one that
// leads out of it is `invalid_params`, one that isn't there `not_found`.

import type { DirEntryInfo, GitFileChange, GitStatus } from "../types/index.ts";
import { type RemoteCheckout, readChange } from "./review.ts";

export interface FilesMethods {
  /** What's in a folder, folders first; without `path` the checkout itself.
   * Git's own folder and those with what was installed or built are left out.
   * A page of it. */
  "files.list": {
    params: RemoteCheckout & { path?: string; after?: number };
    /** No `after`: there are no more. */
    result: { entries: RemoteFolderEntry[]; after?: number };
  };
  /** The files whose path has every word of `query` in it, but for what git
   * ignores. Only so many of them. */
  "files.search": {
    params: RemoteCheckout & { query: string };
    result: { files: { path: string; isBinary?: boolean }[] };
  };
  /** What git says of the files, by path. A page of them. */
  "files.changes": {
    params: RemoteCheckout & { after?: string };
    result: {
      files: RemoteChangedFile[];
      after?: string;
      /** Then git says nothing. */
      isNotARepository?: boolean;
    };
  };
  /** A page of a file's lines: `page`, from 0, or the one with `line`, from 1,
   * on it, or else the first. `path` may be a whole one, as agents write
   * them. */
  "files.text": {
    params: RemoteCheckout & { path: string; page?: number; line?: number };
    result: RemoteFileText;
  };
  /** The file as it is, a piece at a time. */
  "files.bytes": {
    params: RemoteCheckout & { path: string; offset: number };
    result: {
      /** In base64. */
      data: string;
      /** The whole file's. */
      size: number;
      /** With another than an earlier piece's, that one is out of date. */
      version: string;
    };
  };
}

export interface RemoteFolderEntry {
  name: string;
  isDir?: boolean;
  /** No text, image or PDF. */
  isBinary?: boolean;
}

export interface RemoteChangedFile {
  path: string;
  /** With all that's in it. */
  isDir?: boolean;
  /** None: git ignores it. */
  change?: GitFileChange;
  isStaged?: boolean;
}

export interface RemoteFileText {
  /** From the checkout on. */
  path: string;
  text: string;
  /** From 0: the last one, if the file has become shorter. */
  page: number;
  pageCount: number;
  /** The number of the first line here. */
  firstLine: number;
  /** The whole file's. */
  lineCount: number;
  /** A line here was too long, and is cut. */
  isCut?: boolean;
  /** It isn't text: there are no lines. */
  isBinary?: boolean;
}

type Result<M extends keyof FilesMethods> = FilesMethods[M]["result"];

export const readFolder = (result: Result<"files.list">) => ({
  ...result,
  entries: result.entries ?? [],
});

export const readFound = (result: Result<"files.search">) => ({
  ...result,
  files: result.files ?? [],
});

/** One that changed in a way this app doesn't know still changed. */
export const readChanges = (
  result: Result<"files.changes">,
): Result<"files.changes"> => ({
  ...result,
  files: (result.files ?? []).map((file) => ({
    ...file,
    ...(file.change ? { change: readChange(file.change) } : {}),
  })),
});

export const readFileText = (result: RemoteFileText): RemoteFileText => ({
  ...result,
  text: result.text ?? "",
  page: result.page ?? 0,
  pageCount: result.pageCount ?? 1,
  firstLine: result.firstLine ?? 1,
  lineCount: result.lineCount ?? 0,
});

// ---- As the app has it ------------------------------------------------------

/** `folder`: null for the checkout itself. */
export const readFolderEntry = (
  { name, isDir, isBinary }: RemoteFolderEntry,
  folder: string | null,
): DirEntryInfo => ({
  name,
  path: folder === null ? name : `${folder}/${name}`,
  isDir: isDir === true,
  canOpen: isBinary !== true,
});

export function readGitStatus(files: readonly RemoteChangedFile[]): GitStatus {
  const status: GitStatus = { files: [], ignored: [] };
  for (const { path, isDir = false, change, isStaged = false } of files) {
    if (!change) status.ignored.push({ path, isDir });
    else status.files.push({ path, change, isDir, isStaged, origPath: null });
  }
  return status;
}
