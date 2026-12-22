import type { Emoji } from "@ai-leash/core/text";
import type { RefObject } from "react";
import { MenuRow } from "../thread";
import ComposerMenu from "./ComposerMenu";

// The `:` emoji list above the message box, the slash menu's twin
// (`SlashCommandMenu`): each row is the emoji, its shortcode and, muted, what
// it shows. What matches and the highlight are `useEmojiPicker`'s, the keys
// `ComposerView`'s.
export default function EmojiMenu({
  matches,
  activeIndex,
  onSelect,
  onActiveIndexChange,
  anchorRef,
}: {
  matches: Emoji[];
  activeIndex: number;
  onSelect: (emoji: Emoji) => void;
  onActiveIndexChange: (index: number) => void;
  anchorRef: RefObject<HTMLElement | null>;
}) {
  return (
    <ComposerMenu
      anchorRef={anchorRef}
      label="Emoji"
      items={matches}
      activeIndex={activeIndex}
      getKey={(e) => e.emoji}
      onSelect={onSelect}
      onActiveIndexChange={onActiveIndexChange}
      emptyText="No matching emoji."
      renderRow={(e) => (
        <MenuRow label={`${e.emoji} :${e.names[0]}:`} detail={e.description} />
      )}
    />
  );
}
