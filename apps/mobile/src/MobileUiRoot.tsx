import { PREFERENCES, type TopicStore } from "@ai-leash/client/topics";
import { supports } from "@ai-leash/core/remote";
import {
  characterMode,
  characterStylesheet,
  findCharacter,
  NO_CHARACTER,
} from "@ai-leash/core/workspace";
import type { UiHost } from "@ai-leash/ui/host";
import { phoneTheme } from "@ai-leash/ui/mobile";
import {
  CHARACTER_ARTWORK,
  CharacterThemeContext,
} from "@ai-leash/ui/primitives";
import { UiRoot } from "@ai-leash/ui/shell";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useSyncExternalStore,
} from "react";
import type { ComputerHosts } from "./link/computerHosts";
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

const noop = () => () => {};

// The computer's preferences, while it's connected and has them: `useTopic`,
// for a store that's there only with a computer.
function useCharacterOf(topics: TopicStore | null): string | undefined {
  const subscribe = useCallback(
    (listener: () => void) =>
      topics ? topics.subscribe(PREFERENCES, {}, listener) : noop(),
    [topics],
  );
  const told = useSyncExternalStore(subscribe, () =>
    topics ? topics.read(PREFERENCES, {}) : null,
  );
  useEffect(() => topics?.hold(PREFERENCES, {}), [topics]);
  return told?.value?.character;
}

// `UiRoot` in the Sanrio theme of the computer on screen (the `character` of
// its preferences), as the desktop shows it: its palette, colour scheme,
// wording and bundled artwork. A computer's own image stays on it. None
// while there's no computer, or one from before themes.
export function MobileUiRoot({
  link,
  hosts,
  host,
  children,
}: {
  link: HostLink;
  hosts: ComputerHosts;
  host: UiHost;
  children: ReactNode;
}) {
  const state = useSyncExternalStore(link.subscribe, link.getState);
  const current = state?.computers.find((c) => c.id === state.currentId);
  const isFollowed =
    current?.phase === "connected" && supports(current, "preferences");
  const told = useCharacterOf(
    current && isFollowed ? hosts(current.id).topics : null,
  );
  const id = findCharacter(told ?? NO_CHARACTER)?.id ?? NO_CHARACTER;
  useEffect(() => applyCharacter(id), [id]);
  const character = findCharacter(id) ?? null;
  return (
    <UiRoot host={host} theme={phoneTheme} mode={characterMode(id)}>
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
