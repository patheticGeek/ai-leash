import { characterMode, findCharacter } from "@ai-leash/core/workspace";
import { CharacterThemeContext } from "@ai-leash/ui/primitives";
import { UiRoot } from "@ai-leash/ui/shell";
import type { ReactNode } from "react";
import { useCharacterId } from "../lib/character";
import { useCharacterImage } from "../lib/characterArtwork";
import { desktopUiHost } from "./uiHost";

// `UiRoot` with the desktop's host, in the colour scheme of the selected
// Sanrio character (Hello Kitty is light), which it hands every view below
// (`CharacterThemeContext`) for its wording and artwork.
export default function DesktopUiRoot({ children }: { children: ReactNode }) {
  const id = useCharacterId();
  const artwork = useCharacterImage(id);
  const character = findCharacter(id) ?? null;
  return (
    <UiRoot host={desktopUiHost} mode={characterMode(id)}>
      <CharacterThemeContext value={{ character, artwork }}>
        {children}
      </CharacterThemeContext>
    </UiRoot>
  );
}
