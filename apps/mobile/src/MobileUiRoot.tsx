import {
  characterMode,
  characterStylesheet,
  findCharacter,
  NO_CHARACTER,
} from "@ai-leash/core/workspace";
import type { UiHost } from "@ai-leash/ui/host";
import {
  CHARACTER_ARTWORK,
  CharacterThemeContext,
} from "@ai-leash/ui/primitives";
import { UiRoot } from "@ai-leash/ui/shell";
import { type ReactNode, useEffect, useSyncExternalStore } from "react";
import type { HostLink } from "./link/hostLink";

const STYLE_ID = "ai-leash-character";

// Its palette over the theme's tokens, or none.
function applyCharacter(id: string) {
  document.getElementById(STYLE_ID)?.remove();
  const character = findCharacter(id);
  if (!character) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = characterStylesheet(character);
  document.head.appendChild(style);
}

// `UiRoot` in the Sanrio theme of the computer on screen (its
// `character_theme`), as the desktop shows it: its palette, colour scheme,
// wording and bundled artwork. A computer's own image stays on it. None
// while there's no computer, or one from before themes.
export function MobileUiRoot({
  link,
  host,
  children,
}: {
  link: HostLink;
  host: UiHost;
  children: ReactNode;
}) {
  const state = useSyncExternalStore(link.subscribe, link.getState);
  const current = state?.computers.find((c) => c.id === state.currentId);
  const id = current?.character ?? NO_CHARACTER;
  useEffect(() => applyCharacter(id), [id]);
  const character = findCharacter(id) ?? null;
  return (
    <UiRoot host={host} mode={characterMode(id)}>
      <CharacterThemeContext
        value={{
          character,
          artwork: character ? (CHARACTER_ARTWORK[character.id] ?? null) : null,
        }}
      >
        {children}
      </CharacterThemeContext>
    </UiRoot>
  );
}
