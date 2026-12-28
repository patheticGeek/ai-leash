import {
  type MentionableTerminal,
  mentionToken,
  tabMentionText,
  threadMentionText,
} from "@ai-leash/core/text";
import type { LucideIcon } from "lucide-react";

// One row of the `@` menu: a file or folder of the checkout, a thread, a
// terminal or a Browser tab.
export type MentionOption =
  | {
      kind: "file";
      // Relative to the checkout.
      path: string;
      isDir: boolean;
      // The file's own icon (its tab's); a plain file's without one.
      icon?: LucideIcon;
    }
  // `isSide`: a side thread of the thread being typed in.
  | { kind: "thread"; id: string; label: string; isSide: boolean }
  | {
      kind: "terminal";
      id: string;
      label: string;
      source: MentionableTerminal["source"];
    }
  | { kind: "browser"; id: string; label: string };

/** The token picking `option` writes: the one dropping it on the box does. */
export function mentionOptionText(option: MentionOption): string {
  switch (option.kind) {
    case "file":
      return mentionToken(option.isDir ? `${option.path}/` : option.path);
    case "thread":
      return threadMentionText(option.id);
    default:
      return tabMentionText(option.kind, option.id);
  }
}
