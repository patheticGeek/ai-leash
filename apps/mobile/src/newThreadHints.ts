import { HINT_PREFILLS, HINT_TEXTS, pickHint } from "@ai-leash/core/new-thread";

interface Hint {
  text: string;
  /** Puts `text` in the message box. */
  link?: { label: string; text: string };
  /** Only where it can work. */
  needs?: "project" | "threads";
}

/** The desktop's, as far as they hold on a phone. Most important first: the
 * earlier ones are shown more often. */
const HINTS: Hint[] = [
  { text: HINT_TEXTS.agents },
  {
    text: "Need context from another thread? Type @ to find it.",
    link: HINT_PREFILLS.mention,
    needs: "threads",
  },
  { text: HINT_TEXTS.mockups, link: HINT_PREFILLS.mockups },
  { text: HINT_TEXTS.actions, link: HINT_PREFILLS.actions, needs: "project" },
  { text: HINT_TEXTS.summaries },
  {
    text: "In the message box, type / for commands, @ for files, threads and terminals, and ! first to run a command yourself.",
  },
];

export const pickNewThreadHint = (has: {
  project: boolean;
  threads: boolean;
}) => pickHint(HINTS.filter((h) => !h.needs || has[h.needs]));
