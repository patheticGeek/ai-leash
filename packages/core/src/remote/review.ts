// What changed in a checkout, and the comments on it, on the phone: what the
// `review.…` methods (`rpc.ts`) take and give, and what `review:<thread id>`
// tells. `crates/protocol/src/review.rs` mirrors it, under the same rules as
// `messages.ts`.
//
// Looking takes Read; commenting, and sending the comments to the thread's
// agent, Read & write. Paths are relative to the checkout.

import type { HostComment, HostDiffFile } from "../host/index.ts";
import type { GitDiffHunk, GitFileChange } from "../types/index.ts";

/** Nothing, for now: it was done. */
type Done = Record<string, never>;

/** A thread's checkout, or a project's main one. */
export type RemoteCheckout =
  | { threadId: string; projectId?: undefined }
  | { projectId: string; threadId?: undefined };

/** Compared with the last commit, or with where the branch left the default
 * one. Both have the files git doesn't know yet. */
export type RemoteDiffSource = "uncommitted" | "branch";

export interface ReviewMethods {
  /** The files that changed, by path, without their lines. A page of them;
   * `after` is an earlier one's, for the page after that. `failed` if the
   * branch has nothing to be compared with. */
  "review.files": {
    params: RemoteCheckout & { source: RemoteDiffSource; after?: string };
    result: {
      files: RemoteDiffFile[];
      /** No `after`: there are no more. */
      after?: string;
      /** What a branch is compared with, as `origin/main`. */
      base?: string;
      /** Then there's nothing to compare. */
      isNotARepository?: boolean;
      /** Whose comments are on it. None for a project whose own thread isn't
       * there yet (`board.open_thread`). */
      threadId?: string;
    };
  };
  /** What changed in one of them, a page of its lines too. `not_found` once
   * nothing has. */
  "review.file": {
    params: RemoteCheckout & {
      source: RemoteDiffSource;
      path: string;
      /** The file's, if it has one. */
      origPath?: string;
      after?: number;
    };
    /** `file` as it is now: with another `version` than an earlier page's, that
     * one is out of date. */
    result: { file: RemoteDiffFile; hunks: RemoteHunk[]; after?: number };
  };
  /** Those that wait to be sent to a thread's agent, in the order they were
   * left. A page of them. */
  "review.comments": {
    params: { threadId: string; after?: string };
    result: { comments: RemoteComment[]; after?: string };
  };
  /** `commentId`: a new UUID. Asked twice, it's there once. */
  "review.add_comment": {
    params: { threadId: string; commentId: string } & RemoteCommentTarget & {
        body: string;
      };
    result: Done;
  };
  "review.edit_comment": {
    params: { threadId: string; commentId: string; body: string };
    result: Done;
  };
  /** Those that are gone already are fine. */
  "review.delete_comments": {
    params: { threadId: string; commentIds: string[] };
    result: Done;
  };
  /** As `compose.send`. The comments are gone once it's sent, or queued behind
   * a turn that runs. `not_found`, and nothing is sent, if one is gone already:
   * someone else sent it. */
  "review.send": {
    params: {
      threadId: string;
      /** With the comments in it, as the agent reads it. */
      text: string;
      commentIds: string[];
      attachments?: string[];
    };
    result: Done;
  };
}

export interface RemoteDiffFile {
  path: string;
  /** Where a renamed one was. */
  origPath?: string;
  change: GitFileChange;
  additions: number;
  deletions: number;
  /** It has no lines to show. */
  isBinary?: boolean;
  /** It has too many. */
  isTooLarge?: boolean;
  /** Only of what's uncommitted. */
  staging?: "staged" | "unstaged" | "partly";
  /** Another once what changed in it is. */
  version: string;
}

export interface RemoteHunk extends GitDiffHunk {
  /** The page before this one ended in the middle of it: these lines go on from
   * there. */
  isContinued?: boolean;
}

/** The lines a comment is on. */
export interface RemoteCommentTarget {
  /** The whole path of a file that isn't in the checkout. */
  path: string;
  /** From 1, the last one included, as they were when it was left. */
  startLine: number;
  endLine: number;
  /** Those lines then. Empty for a phone on Read when git ignores the file. */
  snippet: string;
  /** The change removed them: the numbers are the old file's. */
  isRemoved?: boolean;
}

export interface RemoteComment extends RemoteCommentTarget {
  id: string;
  body: string;
  /** Epoch milliseconds. */
  createdAt: number;
  /** Where the lines are now. `isOutdated`: nowhere any more. */
  anchor: { startLine: number; endLine: number; isOutdated?: boolean };
}

/** A thread's comments aren't as they were: read them again. What changed in
 * the checkout isn't told. */
export type ReviewTopicEvent = { type: "comments_changed" };

/** Null for one of a newer desktop's. */
export function readReviewEvent(
  event: ReviewTopicEvent,
): ReviewTopicEvent | null {
  return event.type === "comments_changed" ? event : null;
}

const CHANGES: readonly GitFileChange[] = [
  "modified",
  "added",
  "untracked",
  "deleted",
  "renamed",
  "conflicted",
];
const STAGINGS = ["staged", "unstaged", "partly"] as const;

/** One that changed in a way this app doesn't know still changed. */
export const readChange = (change: GitFileChange): GitFileChange =>
  CHANGES.includes(change) ? change : "modified";

function readRemoteFile(file: RemoteDiffFile): RemoteDiffFile {
  const { staging, ...rest } = file;
  return {
    ...rest,
    change: readChange(file.change),
    additions: file.additions ?? 0,
    deletions: file.deletions ?? 0,
    ...(staging && STAGINGS.includes(staging) ? { staging } : {}),
  };
}

type Files = ReviewMethods["review.files"]["result"];
type File = ReviewMethods["review.file"]["result"];
type Comments = ReviewMethods["review.comments"]["result"];

export const readReviewFiles = (result: Files): Files => ({
  ...result,
  files: (result.files ?? []).map(readRemoteFile),
});

export const readReviewFile = (result: File): File => ({
  ...result,
  file: readRemoteFile(result.file),
  hunks: result.hunks ?? [],
});

export const readReviewComments = (result: Comments): Comments => ({
  ...result,
  comments: result.comments ?? [],
});

// ---- As the app has it ------------------------------------------------------

/** `hunks`: none until they're asked for. */
export const readDiffFile = (
  { origPath, isBinary, isTooLarge, staging, ...file }: RemoteDiffFile,
  hunks: GitDiffHunk[] = [],
): HostDiffFile => ({
  ...file,
  origPath: origPath ?? null,
  isBinary: isBinary === true,
  isTooLarge: isTooLarge === true,
  staging: staging ?? null,
  hunks,
});

/** The hunks so far with a page's: one that goes on from the page before is
 * whole again. */
export function joinHunks(
  hunks: readonly GitDiffHunk[],
  page: readonly RemoteHunk[],
): GitDiffHunk[] {
  const joined = [...hunks];
  for (const { header, text, isContinued } of page) {
    const last = isContinued ? joined.pop() : undefined;
    joined.push({ header, text: last ? `${last.text}\n${text}` : text });
  }
  return joined;
}

export const readComment = ({
  anchor,
  ...comment
}: RemoteComment): HostComment => ({
  ...comment,
  anchor: {
    startLine: anchor.startLine,
    endLine: anchor.endLine,
    outdated: anchor.isOutdated === true,
  },
});
