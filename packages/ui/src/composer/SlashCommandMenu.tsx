import type { AcpCommandInfo } from "@ai-leash/core/types";
import type { RefObject } from "react";
import { commandIcon, isLocalCommand, MenuRow } from "../thread";
import ComposerMenu from "./ComposerMenu";

export interface SlashCommandMenuProps {
  matches: AcpCommandInfo[];
  activeIndex: number;
  onSelect: (command: AcpCommandInfo) => void;
  onActiveIndexChange: (index: number) => void;
  // The thread input box the list opens above (it's a popover, not part of it).
  anchorRef: RefObject<HTMLElement | null>;
}

// The "/" autocomplete list anchored above the thread input, in the command
// palette's row style (`ComposerMenu`): the app's commands, then the
// agent's, each `/name`, its description muted, its argument hint at the
// end. Presentational: which commands match, the highlight and the
// dismissed-until-the-query-changes bookkeeping are `useSlashCommands`,
// and the keys `ComposerView`'s (one handler, so a plain Enter that isn't
// for the menu falls through to sending). Focus never leaves the textarea.
export default function SlashCommandMenu({
  matches,
  activeIndex,
  onSelect,
  onActiveIndexChange,
  anchorRef,
}: SlashCommandMenuProps) {
  return (
    <ComposerMenu
      anchorRef={anchorRef}
      label="Slash commands"
      items={matches}
      activeIndex={activeIndex}
      getKey={(c) => c.name}
      getGroup={(c) => (isLocalCommand(c) ? "Built-in" : "Agent")}
      onSelect={onSelect}
      onActiveIndexChange={onActiveIndexChange}
      emptyText="No matching commands."
      renderRow={(c) => (
        <MenuRow
          icon={commandIcon(c)}
          label={`/${c.name}`}
          detail={c.description || undefined}
          end={c.hint ?? undefined}
        />
      )}
    />
  );
}
