/** The user's message that has a thread's agent clean up what it left behind
 * (`Thread.needsCleanup`). */
export const CLEANUP_REQUEST = `Please clean up what this thread left behind.

Look back over the whole thread, with its sub-agents and side threads, for what was made outside the task's own changes: extra worktrees and branches, temporary files, database changes, services. Revert or remove what's still there, then call \`set_needs_cleanup\` with false.

Leave what can't be undone, or looks like it's still needed, and tell me about it.`;

/** Once that's sent, to `count` agents. */
export const askedToCleanUp = (count = 1) =>
  count === 1
    ? "The agent was asked to clean up."
    : "The agents were asked to clean up.";
