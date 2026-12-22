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

// Whether `ThreadStatus` shows anything: an empty end slot still adds a row
// gap, so a row leaves it out.
export function hasThreadStatus(
  activity: ThreadActivity | undefined,
  lastReplyAt: number | null = null,
): boolean {
  return (
    activity?.startedAtMs != null ||
    !!activity?.runningUnder ||
    lastReplyAt !== null
  );
}
