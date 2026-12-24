// The selected Sanrio character theme (the characters themselves are
// `@ai-leash/core/workspace`'s `CHARACTERS`). The backend keeps the selection
// (`crates/core/src/character.rs`), so agents' background turns see it; this
// mirrors it for the UI and retints the theme's tokens with the character's
// palette, as a stylesheet over them ("none" removes it).

import { CHARACTERS, NO_CHARACTER } from "@ai-leash/core/workspace";
import { useSyncExternalStore } from "react";
import { LS_KEYS } from "./localStorageKeys";
import { api } from "./tauriApi";

const STYLE_ID = "ai-leash-character";
let selectedCharacterId = NO_CHARACTER;
let pendingSelection = Promise.resolve();

export function getCharacterId(): string {
  return selectedCharacterId;
}

const listeners = new Set<() => void>();
export function subscribeCharacter(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function notifyCharacterChanged() {
  for (const fn of listeners) fn();
}

export function useCharacterId() {
  return useSyncExternalStore(subscribeCharacter, getCharacterId);
}

export function applyCharacter(id: string) {
  document.getElementById(STYLE_ID)?.remove();
  const c = CHARACTERS.find((x) => x.id === id);
  if (!c) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  // !important: the theme's tokens may be set inline on the Theme element.
  style.textContent = `[data-astryx-theme] {
  --color-accent: ${c.accent} !important;
  --color-text-accent: ${c.accent} !important;
  --color-icon-accent: ${c.accent} !important;
  --color-accent-muted: color-mix(in srgb, ${c.accent} 35%, #000) !important;
  --color-on-accent: ${c.onAccent} !important;
  --color-background-surface: ${c.surface} !important;
  --color-background-body: ${c.body} !important;
  --color-background-muted: ${c.body} !important;
  --color-background-card: ${c.card} !important;
  --color-background-popover: ${c.card} !important;
  --color-border-emphasized: ${c.border} !important;${
    c.text
      ? `
  --color-text-primary: ${c.text} !important;
  --color-text-secondary: ${c.textSecondary} !important;
  --color-text-info: ${c.info} !important;
  --color-text-blue: ${c.info} !important;
  --color-border-blue: ${c.info} !important;
  --color-text-yellow: ${c.text} !important;
  --color-border-yellow: ${c.highlight} !important;`
      : ""
  }
}`;
  document.head.appendChild(style);
}

export function setCharacter(id: string): Promise<void> {
  const update = pendingSelection.then(async () => {
    await api.setCharacterTheme(id);
    selectedCharacterId = id;
    applyCharacter(id);
    notifyCharacterChanged();
  });
  // A failed selection is reported to its caller, but must not block retries.
  pendingSelection = update.catch(() => {});
  return update;
}

export async function bootCharacter() {
  const snapshot = await api.getCharacterTheme();
  const id = snapshot.persisted
    ? snapshot.id
    : (CHARACTERS.find((c) => c.id === localStorage.getItem(LS_KEYS.character))
        ?.id ?? NO_CHARACTER);
  if (!snapshot.persisted) await api.setCharacterTheme(id);
  selectedCharacterId = id;
  applyCharacter(id);
}
