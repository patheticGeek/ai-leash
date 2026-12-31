import { HINT_PREFILLS, HINT_TEXTS } from "@ai-leash/core/new-thread";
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

const prefill = (id: keyof typeof HINT_PREFILLS): NewThreadHint["link"] => {
  const { label, text } = HINT_PREFILLS[id];
  return { label, action: { kind: "prefill", text } };
};

/** Most important first: `pickHint` shows the earlier ones more often. */
export const NEW_THREAD_HINTS: NewThreadHint[] = [
  {
    id: "agents",
    text: HINT_TEXTS.agents,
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
    link: prefill("mention"),
    needs: "threads",
  },
  {
    id: "mockups",
    text: HINT_TEXTS.mockups,
    link: prefill("mockups"),
  },
  {
    id: "actions",
    text: HINT_TEXTS.actions,
    link: prefill("actions"),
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
    text: HINT_TEXTS.summaries,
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
    text: "In the message box, type / for commands, @ for files, threads, terminals and Browser tabs, and : for an emoji.",
  },
];

/** The hints that can work on this new-thread screen, in order. */
export function offeredHints(has: {
  project: boolean;
  threads: boolean;
}): NewThreadHint[] {
  return NEW_THREAD_HINTS.filter((h) => !h.needs || has[h.needs]);
}
