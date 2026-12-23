// What a thread is doing, as a row for it shows it: the nav panel's, and the
// phone's list.

// What a thread waits for the user to do: approve an action, or answer a
// question.
export type ThreadAttentionKind = "approval" | "question";

export interface ThreadActivity {
  // When its running turn started (ms since the epoch); null or absent when
  // no turn runs.
  startedAtMs?: number | null;
  // What runs under it, in words ("2 sub-agents running"); "" for nothing.
  runningUnder?: string;
  attention?: ThreadAttentionKind | null;
}

// One at a time: its own turn runs; else its sub-agents or background
// terminals still do (its turn is over, but it isn't finished); else nothing,
// and a row shows how long ago it replied.
export type ThreadWork = "turn" | "under" | null;

export function threadWork(activity: ThreadActivity | undefined): ThreadWork {
  if (activity?.startedAtMs != null) return "turn";
  return activity?.runningUnder ? "under" : null;
}

// Whether a row has a status to show: an empty end slot still adds a row
// gap, so a row leaves it out.
export function hasThreadStatus(
  activity: ThreadActivity | undefined,
  lastReplyAt: number | null = null,
): boolean {
  return threadWork(activity) !== null || lastReplyAt !== null;
}
