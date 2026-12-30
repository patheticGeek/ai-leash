/** What a hint on the new-thread screen says, wherever it's shown. An app adds
 * what its link does. */
export const HINT_TEXTS = {
  agents:
    "Each thread can use a different agent, and an agent can start sub-agents on another one: a strong model to plan, a cheaper one for simple work.",
  mockups:
    "Want to see it before it's built? Ask for a mockup and it runs right here in the thread.",
  actions:
    "Stop retyping build, test and dev-server commands. Ask the agent to find the ones worth saving as actions.",
  summaries:
    "Thread getting long and slow? Run /compact to boil it down to a summary and keep going with fresh context.",
} as const;

export const ACTIONS_PREFILL =
  "Look through this project and find commands worth adding as ai-leash actions (build, test, lint, dev server, and so on). Suggest the best ones, then add them.";

/** What a hint's link puts in the message box. */
export const HINT_PREFILLS = {
  mention: { label: "Find a thread", text: "@thread:" },
  mockups: {
    label: "Try a mockup",
    text: "Show me two different mockups for ",
  },
  actions: { label: "Find actions", text: ACTIONS_PREFILL },
} as const;

/**
 * One of `hints` at random, earlier ones more often: of n hints the first
 * weighs n, the next n - 1, down to 1 for the last. `random` is injectable
 * for tests.
 */
export function pickHint<T>(
  hints: readonly T[],
  random: () => number = Math.random,
): T {
  const n = hints.length;
  let left = random() * ((n * (n + 1)) / 2);
  for (const [i, hint] of hints.entries()) {
    left -= n - i;
    if (left < 0) return hint;
  }
  return hints[n - 1];
}

/** The message box's text once a hint's `text` is put in it: after what the
 * user had typed, if anything, and not twice in a row. */
export function addPrefill(typed: string, text: string): string {
  if (!typed.trim()) return text;
  if (typed.endsWith(text)) return typed;
  return `${typed}${/\s$/.test(typed) ? "" : " "}${text}`;
}
