// The selected Sanrio character theme (the characters themselves are
// `@ai-leash/core/workspace`'s `CHARACTERS`). It's one of the computer's
// preferences (`HostPreferences.character`), so agents' background turns and
// paired phones see it too; this retints the theme's tokens with the
// character's palette, as a stylesheet over them ("none" removes it).

import {
  characterStylesheet,
  findCharacter,
  NO_CHARACTER,
} from "@ai-leash/core/workspace";
import {
  getPreferences,
  savePreferences,
  subscribePreferences,
  usePreference,
} from "../data/preferences";
import { LS_KEYS } from "./localStorageKeys";

const STYLE_ID = "ai-leash-character";

/** The id of one this version knows, or `NO_CHARACTER`. */
function known(id: string | undefined): string {
  return findCharacter(id ?? NO_CHARACTER)?.id ?? NO_CHARACTER;
}

export function useCharacterId(): string {
  return known(usePreference("character"));
}

export function applyCharacter(id: string) {
  document.getElementById(STYLE_ID)?.remove();
  const c = findCharacter(id);
  if (!c) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = characterStylesheet(c);
  document.head.appendChild(style);
}

/** Rejects with why when the computer refuses it; nothing changes until it's
 * saved. */
export function setCharacter(id: string): Promise<void> {
  return savePreferences({ character: id });
}

/** After `bootPreferences`: themes the window now and on every change. One a
 * window kept itself, before the computer had it, is handed over once. */
export function bootCharacter(): void {
  const selected = getPreferences().character;
  applyCharacter(known(selected));
  subscribePreferences((next, prev) => {
    if (next.character !== prev.character)
      applyCharacter(known(next.character));
  });
  const kept = localStorage.getItem(LS_KEYS.character);
  if (kept === null) return;
  const handOver =
    selected === undefined && known(kept) !== NO_CHARACTER
      ? setCharacter(kept)
      : Promise.resolve();
  handOver
    .then(() => localStorage.removeItem(LS_KEYS.character))
    .catch(console.error);
}
