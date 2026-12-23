// The desktop app's shortcuts that do something here, as `Kbd` spells them.

export const SHORTCUTS = {
  palette: "mod+k",
  navPanel: "mod+b",
  sidePanel: "mod+j",
} as const;

export type ShortcutId = keyof typeof SHORTCUTS;

const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);

// "⌘K" or "Ctrl+K", for a label or a tooltip.
export function shortcutText(id: ShortcutId): string {
  const key = SHORTCUTS[id].slice("mod+".length).toUpperCase();
  return isMac ? `⌘${key}` : `Ctrl+${key}`;
}

// Saves a review comment.
export const saveKeys = isMac ? "⌘↵" : "⌃↵";

export function shortcutOf(event: KeyboardEvent): ShortcutId | null {
  const hasMod = isMac ? event.metaKey : event.ctrlKey;
  if (!hasMod || event.shiftKey || event.altKey) return null;
  const keys = `mod+${event.key.toLowerCase()}`;
  const ids = Object.keys(SHORTCUTS) as ShortcutId[];
  return ids.find((id) => SHORTCUTS[id] === keys) ?? null;
}
