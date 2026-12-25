// Starting a thread from the phone: what the `new_thread.…` methods
// (`rpc.ts`) take and give. `crates/protocol/src/new_thread.rs` mirrors it,
// under the same rules as `messages.ts`.
//
// There's no thread until its first message is sent, so the phone keeps what
// the user picks for it, and says it each time. Files for it go up by
// `compose.upload_…`.

import type { StartingContext } from "../types/index.ts";
import type {
  AgentModels,
  ComposeOptions,
  ComposePick,
  MentionedThread,
} from "./compose.ts";

/** Nothing. */
type None = Record<string, never>;

interface InProject {
  /** None: a thread without one, in the user's home folder. */
  projectId?: string;
}

/** A checkout there is: a worktree's folder, or else the main one. */
interface InCheckout extends InProject {
  worktree?: string;
}

export interface NewThreadMethods {
  /** Those the computer lists. A phone can't add one. */
  "new_thread.projects": {
    params: None;
    result: { projects: NewThreadProject[] };
  };
  /** Who would answer. What isn't picked is as it would be on the computer:
   * what's set there for new threads, or what the project's last thread was
   * on. */
  "new_thread.options": {
    params: InProject & ComposePick;
    result: ComposeOptions;
  };
  "new_thread.models": { params: None; result: { agents: AgentModels[] } };
  /** Where a thread of the project can work. No `main`: it doesn't use git,
   * and its folder is all there is. */
  "new_thread.checkouts": {
    params: InProject;
    result: {
      main?: MainCheckout;
      /** Besides the main checkout. */
      worktrees: RemoteWorktree[];
      /** The ones checked out last come first. */
      branches: string[];
    };
  };
  /** What an agent is given there before it's asked anything. One that
   * `isExternal` only gets the skills and Actions. */
  "new_thread.starts_with": { params: InCheckout; result: StartingContext };
  /** As `compose.files` and `compose.threads`, for a thread there isn't yet. */
  "new_thread.files": {
    params: InCheckout & { query: string };
    result: { files: { path: string; isDir?: boolean }[] };
  };
  "new_thread.threads": {
    params: InProject;
    result: { threads: MentionedThread[] };
  };
  /** Creates the thread and sends its first message, or runs `command` in
   * place of one. Nothing is created when it fails. Said again with the same
   * `threadId`, a UUID the phone makes up, it's done once: an answer can get
   * lost on the way. */
  "new_thread.start": {
    params: InCheckout &
      ComposePick & {
        threadId: string;
        newWorktree?: NewWorktree;
        text?: string;
        /** Ids of finished uploads. */
        attachments?: string[];
        command?: string;
      };
    result: { threadId: string };
  };
}

export interface NewThreadProject {
  /** `RemoteProject`'s. */
  id: string;
  name: string;
  /** Its folder, for the user to read: the home folder is `~`. */
  path?: string;
  /** Epoch seconds, 0 for never. */
  lastOpenedAt?: number;
}

interface MainCheckout {
  /** None: no branch is checked out. */
  branch?: string;
  /** Files with changes that aren't committed. */
  changedFiles?: number;
}

export interface RemoteWorktree {
  /** Its folder, by which it's picked. */
  path: string;
  branch?: string;
}

export interface NewWorktree {
  branch: string;
  /** `branch` is new, and starts from this one. None: there is one already,
   * checked out nowhere. */
  base?: string;
}

/** What isn't said is nothing. */
export const readStartsWith = (found: StartingContext): StartingContext => ({
  agentsMd: found.agentsMd ?? [],
  globalMemory: found.globalMemory ?? false,
  projectMemory: found.projectMemory ?? false,
  skills: found.skills ?? 0,
  actions: found.actions ?? 0,
});
