import type { ComposeKeys } from "@ai-leash/ui/settings";
import { formatShortcut } from "@/lib/shortcuts";

/** The message box's shortcuts, as this platform writes them. */
export const COMPOSE_KEYS: ComposeKeys = {
  enter: formatShortcut("enter"),
  newLine: formatShortcut("shift+enter"),
  send: formatShortcut("mod+enter"),
};
