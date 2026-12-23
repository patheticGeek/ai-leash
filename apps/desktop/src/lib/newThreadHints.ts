import type { PanelId } from "@ai-leash/ui/settings";
import { formatShortcut, SHORTCUTS } from "./shortcuts";

/** What following a hint's link does (`NewThreadHero` carries it out). */
export type HintAction =
  // Opens Settings on `panel`, with the card or row titled `setting` scrolled
  // into view.
  | { kind: "settings"; panel: PanelId; setting?: string }
  // Puts `text` in the message box, with the caret at its end.
  | { kind: "prefill"; text: string }
  // Opens the project's board.
  | { kind: "board" };

export interface NewThreadHint {
  id: string;
  text: string;
  link?: { label: string; action: HintAction };
  // Only offered where it can work: in a project, or where there's a thread to
  // mention.
  needs?: "project" | "threads";
}

export const ACTIONS_PREFILL =
  "Look through this project and find commands worth adding as ai-leash actions (build, test, lint, dev server, and so on). Suggest the best ones, then add them.";

/** Most important first: `pickHint` shows the earlier ones more often. */
export const NEW_THREAD_HINTS: NewThreadHint[] = [
  {
    id: "agents",
    text: "Each thread can use a different agent, and an agent can start sub-agents on another one: a strong model to plan, a cheaper one for simple work.",
    link: {
      label: "Agent defaults",
      action: {
        kind: "settings",
        panel: "agents",
        setting: "Default model, effort and permission level",
      },
    },
  },
  {
    id: "board",
    text: "Plan work on the project's board. Each task you start gets its own thread and git worktree.",
    link: { label: "Open the board", action: { kind: "board" } },
    needs: "project",
  },
  {
    id: "mention-thread",
    text: "Need context from another thread? Drag it into the message box, or type @ to find it.",
    link: {
      label: "Find a thread",
      action: { kind: "prefill", text: "@thread:" },
    },
    needs: "threads",
  },
  {
    id: "mockups",
    text: "Want to see it before it's built? Ask for a mockup and it runs right here in the thread.",
    link: {
      label: "Try a mockup",
      action: { kind: "prefill", text: "Show me two different mockups for " },
    },
  },
  {
    id: "actions",
    text: "Stop retyping build, test and dev-server commands. Ask the agent to find the ones worth saving as actions.",
    link: {
      label: "Find actions",
      action: { kind: "prefill", text: ACTIONS_PREFILL },
    },
  },
  // No link: a new thread's Diff tab takes no comments until its first message.
  {
    id: "review",
    text: "Review the agent's work like a pull request: comment on lines in the Diff tab or a file, then send them all as one review.",
  },
  {
    id: "side-thread",
    text: `Want to ask something without derailing the agent? Press ${formatShortcut(SHORTCUTS.newSideThread.keys)} for a side thread, and pick which agent answers it.`,
    link: {
      label: "Side thread agent",
      action: { kind: "settings", panel: "agents", setting: "Side thread" },
    },
  },
  {
    id: "usage",
    text: "See your Claude Code and Copilot limits and spend in one place, in Settings > Usage.",
    link: { label: "Open Usage", action: { kind: "settings", panel: "usage" } },
  },
  {
    id: "summaries",
    text: "Thread getting long and slow? Run /compact to boil it down to a summary and keep going with fresh context.",
  },
  {
    id: "permissions",
    text: "Set a permission level per thread type in Settings > Agents: Ask first, Auto-review or Full access. Sub-agents run at their thread's level.",
    link: {
      label: "Agent defaults",
      action: {
        kind: "settings",
        panel: "agents",
        setting: "Default model, effort and permission level",
      },
    },
  },
  {
    id: "collapse",
    text: "The agent’s earlier steps fold into one row, so its latest message stays easy to find. Prefer to watch every step? Turn it off.",
    link: {
      label: "Thread settings",
      action: {
        kind: "settings",
        panel: "thread",
        setting: "Collapse the agent's steps",
      },
    },
  },
  {
    id: "shortcuts",
    text: "In the message box, type / for commands, @ for files and threads, and : for an emoji.",
  },
];

/** The hints that can work on this new-thread screen, in order. */
export function offeredHints(has: {
  project: boolean;
  threads: boolean;
}): NewThreadHint[] {
  return NEW_THREAD_HINTS.filter((h) => !h.needs || has[h.needs]);
}

/**
 * One of `hints` at random, earlier ones more often: of n hints the first
 * weighs n, the next n - 1, down to 1 for the last. `random` is injectable
 * for tests.
 */
export function pickHint(
  hints: NewThreadHint[],
  random: () => number = Math.random,
): NewThreadHint {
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
