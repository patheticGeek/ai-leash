import {
  type Character,
  type CharacterCopy,
  characterCopy,
  NO_CHARACTER,
} from "@ai-leash/core/workspace";
import { createContext, use } from "react";

/**
 * The Sanrio character theme an app has selected (Settings > Sanrio), for
 * the views that change with it: the new-thread greeting and artwork, the
 * nav panel's logo, and the wording of the composer and activity labels.
 * Read by views deep in the transcript, so a context rather than a prop
 * through every row. With no provider (the web demo, a story that doesn't
 * set one) there's no theme: the default look and wording. The phone
 * provides the theme of the computer it shows.
 */
export interface CharacterTheme {
  character: Character | null;
  /** The image shown for it: the user's own, else its prototype artwork. */
  artwork: string | null;
}

export const NO_CHARACTER_THEME: CharacterTheme = {
  character: null,
  artwork: null,
};

export const CharacterThemeContext =
  createContext<CharacterTheme>(NO_CHARACTER_THEME);

export function useCharacterTheme(): CharacterTheme {
  return use(CharacterThemeContext);
}

/** The selected character's wording, or the default. */
export function useCharacterCopy(): CharacterCopy {
  return characterCopy(useCharacterTheme().character?.id ?? NO_CHARACTER);
}
