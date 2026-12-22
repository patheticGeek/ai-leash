import type { PanelId } from "@ai-leash/ui/settings";

// The new-thread hints, most important first (the first five are the essentials, the rest are easy-to-miss settings). `prefill` is text the
// hint puts in the message box when its link is followed; `setting` is the
// card or row title its link scrolls into view on `panel`.
export interface NewThreadHint {
  id: string;
  text: string;
  panel: PanelId;
  linkLabel: string;
  setting?: string;
  prefill?: string;
}

export const ACTIONS_PREFILL =
  "Look through this project and find commands worth adding as ai-leash actions (build, test, lint, dev server, and so on). Suggest the best ones, then add them.";

export const NEW_THREAD_HINTS: NewThreadHint[] = [
  {
    id: "agents",
    text: "Give each kind of thread its own agent: a strong model for project threads, a fast, cheap one for side threads and sub-agents.",
    panel: "agents",
    linkLabel: "Agent defaults",
    setting: "Default model, effort and permission level",
  },
  {
    id: "summaries",
    text: "Thread getting long and slow? Run /compact to boil it down to a summary and keep going with fresh context.",
    panel: "thread",
    linkLabel: "Thread settings",
  },
  {
    id: "collapse",
    text: "The agent’s earlier steps fold into one row, so its latest message stays easy to find. Prefer to watch every step? Turn it off.",
    panel: "thread",
    linkLabel: "Thread settings",
    setting: "Collapse the agent's steps",
  },
  {
    id: "actions",
    text: "Stop retyping build, test and dev-server commands. Ask the agent to find the ones worth saving as actions.",
    panel: "thread",
    linkLabel: "Find actions",
    prefill: ACTIONS_PREFILL,
  },
  {
    id: "permissions",
    text: "Set a permission level per thread type in Settings > Threads: Ask first, Auto-review or Full access. Sub-agents run at their thread's level.",
    panel: "agents",
    linkLabel: "Agent defaults",
    setting: "Default model, effort and permission level",
  },
  {
    id: "side-thread",
    text: "Want to ask something without derailing the agent? Press Ctrl+Shift+C for a side thread, and pick which agent answers it.",
    panel: "agents",
    linkLabel: "Side thread agent",
    setting: "Side thread",
  },
  {
    id: "compose",
    text: "Write long prompts? Turn on Compose mode so Enter adds a new line and Ctrl+Enter sends.",
    panel: "thread",
    linkLabel: "Thread settings",
    setting: "Compose mode",
  },
  {
    id: "editor",
    text: "The top bar's Open button can launch your own editor, such as VS Code or Zed, on the project.",
    panel: "editor",
    linkLabel: "External editor",
  },
  {
    id: "fonts",
    text: "Text too small or too plain? Change the interface and code fonts and their sizes.",
    panel: "fonts",
    linkLabel: "Fonts",
  },
  {
    id: "debug",
    text: "Curious what an external agent is really doing? Debug mode shows the raw ACP events it sends.",
    panel: "debug",
    linkLabel: "Debug settings",
    setting: "Debug mode",
  },
];

/** One hint chosen at random; `random` is injectable for tests. */
export function pickHint(random: () => number = Math.random): NewThreadHint {
  const i = Math.min(
    NEW_THREAD_HINTS.length - 1,
    Math.floor(random() * NEW_THREAD_HINTS.length),
  );
  return NEW_THREAD_HINTS[i];
}
