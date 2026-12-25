// What the user does to a thread itself from the phone: what the
// `thread_actions.…` methods (`rpc.ts`) take and give.
// `crates/protocol/src/thread_actions.rs` mirrors it, under the same rules as
// `messages.ts`.
//
// The list hears of it as of any change to a thread (`thread`,
// `thread_removed`). Emptying and compacting one is `compose.…`, as picking
// its agent is. A project's own thread takes none of this but a side thread.

import type { RemoteSideThread } from "./rpc.ts";

/** Nothing, for now: it was done. */
type Done = Record<string, never>;

interface OnThread {
  threadId: string;
}

export interface ThreadActionsMethods {
  "thread_actions.rename": {
    params: OnThread & { title: string };
    result: Done;
  };
  /** Done also finishes the board task it works on, if any, and removes its
   * worktree. */
  "thread_actions.set_done": {
    params: OnThread & {
      isDone: boolean;
      /** The task the user said may lose what's in its worktree. */
      confirmedTaskId?: string;
    };
    /** With `needsConfirmation` nothing was done: the user has to say so
     * first. */
    result: { needsConfirmation?: FinishConfirmation };
  };
  /** With its sub-agents and side threads; what runs is stopped first. A side
   * thread, too. */
  "thread_actions.delete": { params: OnThread; result: Done };
  "thread_actions.open_side_thread": {
    /** `sideThreadId`: a new UUID. Asked again with the same one, after an
     * answer that got lost, there's still one side thread. */
    params: OnThread & { sideThreadId: string };
    /** Without a title, until something is written in it. */
    result: { sideThread: RemoteSideThread };
  };
  /** By its own id. Not while it runs. */
  "thread_actions.delete_sub_agent": { params: OnThread; result: Done };
  /** A background terminal (`RemoteTerminal`). Its agent is told that it was the
   * user. Nothing happens to one that has ended. */
  "thread_actions.stop_terminal": {
    params: { terminalId: string };
    result: Done;
  };
}

/** A worktree with work in it that's nowhere else. */
export interface FinishConfirmation {
  taskId: string;
  taskNumber: number;
  /** `git status --porcelain` lines. Of these and the next, the first
   * thousand. */
  uncommitted: string[];
  /** `<short hash> <subject>` of each commit no other branch has. */
  unmergedCommits: string[];
}

export function readSetDone({
  needsConfirmation: asked,
}: ThreadActionsMethods["thread_actions.set_done"]["result"]): ThreadActionsMethods["thread_actions.set_done"]["result"] {
  if (!asked) return {};
  const { uncommitted = [], unmergedCommits = [] } = asked;
  return { needsConfirmation: { ...asked, uncommitted, unmergedCommits } };
}
