// A checkout's branches and its project's worktrees on the phone: what the
// `git.…` methods (`rpc.ts`) take and give. `crates/protocol/src/git.rs`
// mirrors it, under the same rules as `messages.ts`.
//
// Reading them takes only Read, the rest Read & write. A branch or worktree has
// to be one the computer lists, or it's `not_found`. What git refuses is
// `failed`, with git's own words.

import type { GitBranch, GitWorktree } from "../types/index.ts";
import type { RemoteCheckout } from "./review.ts";

export interface GitMethods {
  /** Those on the computer: the checked out one, then those that were last. A
   * page of them. */
  "git.branches": {
    params: RemoteCheckout & { after?: number };
    /** No `after`: there are no more. */
    result: {
      branches: { name: string; isCurrent?: boolean }[];
      after?: number;
      isNotARepository?: boolean;
    };
  };
  /** The project's checkouts, the main one first. */
  "git.worktrees": {
    params: RemoteCheckout;
    result: { worktrees: RemoteWorktree[]; isNotARepository?: boolean };
  };
  /** Checks a branch out. With `base` it's a new one, made off that. */
  "git.switch": {
    params: RemoteCheckout & {
      /** In another worktree of the project's than that checkout. */
      worktreePath?: string;
      branch: string;
      base?: string;
    };
    result: Record<string, never>;
  };
  /** Makes one on a branch, which is new with `base`. */
  "git.create_worktree": {
    params: RemoteCheckout & { branch: string; base?: string };
    result: { path: string };
  };
  /** Not the main checkout, nor the one that's asked about. */
  "git.delete_worktree": {
    params: RemoteCheckout & {
      path: string;
      /** With its changes that aren't committed. */
      isForced?: boolean;
    };
    result: Record<string, never>;
  };
  "git.delete_branch": {
    params: RemoteCheckout & {
      branch: string;
      /** With commits that are nowhere else. */
      isForced?: boolean;
    };
    result: Record<string, never>;
  };
}

export interface RemoteWorktree {
  /** Whole, as `new_thread.start` takes it. */
  path: string;
  /** None: no branch is checked out there. */
  branch?: string;
  /** The main checkout. */
  isPrimary?: boolean;
  /** The one that was asked about. */
  isCurrent?: boolean;
}

type Result<M extends keyof GitMethods> = GitMethods[M]["result"];

export const readBranches = (result: Result<"git.branches">) => ({
  ...result,
  branches: result.branches ?? [],
});

export const readWorktrees = (result: Result<"git.worktrees">) => ({
  ...result,
  worktrees: result.worktrees ?? [],
});

// ---- As the app has it ------------------------------------------------------

export const readBranch = ({
  name,
  isCurrent,
}: Result<"git.branches">["branches"][number]): GitBranch => ({
  name,
  isCurrent: isCurrent === true,
});

export const readWorktree = ({
  path,
  branch,
  isPrimary,
  isCurrent,
}: RemoteWorktree): GitWorktree & { isCurrent: boolean } => ({
  path,
  branch: branch ?? null,
  isPrimary: isPrimary === true,
  isCurrent: isCurrent === true,
});
