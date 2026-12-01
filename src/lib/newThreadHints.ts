import type { PanelId } from "../features/settings/panels";

// The five new-thread hints, most important first. `prefill` is text the
// hint puts in the message box when its link is followed.
export interface NewThreadHint {
  id: string;
  text: string;
  panel: PanelId;
  linkLabel: string;
  prefill?: string;
}

export const ACTIONS_PREFILL =
  "Look through this project and find commands worth adding as ai-leash actions (build, test, lint, dev server, and so on). Suggest the best ones, then add them.";

export const NEW_THREAD_HINTS: NewThreadHint[] = [
  {
    id: "agents",
    text: "Each chat can use its own agent and model; pick one in the chat bar, or set the default.",
    panel: "agents",
    linkLabel: "Agent settings",
  },
  {
    id: "summaries",
    text: "Type /compact to summarise a long chat and free up context.",
    panel: "chat",
    linkLabel: "Chat settings",
  },
  {
    id: "collapse",
    text: "Finished turns fold into one “Worked for” row; turn that off to keep every step on show.",
    panel: "chat",
    linkLabel: "Chat settings",
  },
  {
    id: "actions",
    text: "Actions run your project's commands in one click. Ask the agent to find ones worth adding.",
    panel: "chat",
    linkLabel: "Ask the agent",
    prefill: ACTIONS_PREFILL,
  },
  {
    id: "hints",
    text: "These hints can be turned off whenever you like.",
    panel: "chat",
    linkLabel: "Chat settings",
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
