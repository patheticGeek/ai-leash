import {
  CommandPaletteEmpty,
  CommandPaletteFooter,
  CommandPaletteGroup,
  CommandPaletteItem,
  CommandPaletteList,
} from "@astryxdesign/core/CommandPalette";
import { Divider } from "@astryxdesign/core/Divider";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { Fragment, type ReactNode, type RefObject, useContext } from "react";
import { TouchPromptsContext } from "../thread/promptContext";
import InputAnchoredPopover from "./InputAnchoredPopover";

const styles = stylex.create({
  list: { maxHeight: "14rem" },
});

// A consecutive run of rows under one group heading (or none).
interface Run {
  group: string | undefined;
  start: number;
  end: number;
}

// The frame of the composer's autocomplete menus (`/` commands, `@` files, `:` emoji):
// the command palette's own parts, standalone, in the popover above the thread
// input (`InputAnchoredPopover`, the app's popover surface) — so the rows,
// their highlight, group headings, empty state and key-hint footer are the
// palette's. Presentational: the caller owns what matches and the
// highlighted index, `ComposerView` the keys, and focus never leaves the textarea (the
// popover doesn't take it, and mouse-down inside is swallowed). Groups are
// runs of consecutive rows with the same `getGroup`, so the highlight's
// index stays the row's index in `items`.
export default function ComposerMenu<T>({
  anchorRef,
  label,
  items,
  activeIndex,
  getKey,
  getGroup,
  renderRow,
  onSelect,
  onActiveIndexChange,
  emptyText,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  label: string;
  items: T[];
  activeIndex: number;
  getKey: (item: T) => string;
  getGroup?: (item: T) => string | undefined;
  renderRow: (item: T) => ReactNode;
  onSelect: (item: T) => void;
  onActiveIndexChange: (index: number) => void;
  emptyText: string;
}) {
  const isTouch = useContext(TouchPromptsContext);
  // A standalone `CommandPaletteItem` scrolls itself into view when it
  // becomes the highlighted row, so the arrow keys keep it visible.
  const rows = items.map((item, i) => (
    <CommandPaletteItem
      key={getKey(item)}
      value={getKey(item)}
      isHighlighted={i === activeIndex}
      onMouseEnter={() => onActiveIndexChange(i)}
      onSelect={() => onSelect(item)}
    >
      {renderRow(item)}
    </CommandPaletteItem>
  ));
  const runs: Run[] = [];
  items.forEach((item, i) => {
    const group = getGroup?.(item);
    const last = runs[runs.length - 1];
    if (last && last.group === group) last.end = i + 1;
    else runs.push({ group, start: i, end: i + 1 });
  });

  return (
    <InputAnchoredPopover anchorRef={anchorRef} label={label}>
      <VStack>
        <CommandPaletteList
          label={label}
          xstyle={styles.list}
          onMouseDown={(e: React.MouseEvent) => e.preventDefault()}
        >
          {items.length === 0 ? (
            <CommandPaletteEmpty>{emptyText}</CommandPaletteEmpty>
          ) : (
            runs.map((run) =>
              run.group ? (
                <CommandPaletteGroup key={run.start} heading={run.group}>
                  {rows.slice(run.start, run.end)}
                </CommandPaletteGroup>
              ) : (
                <Fragment key={run.start}>
                  {rows.slice(run.start, run.end)}
                </Fragment>
              ),
            )
          )}
        </CommandPaletteList>
        {!isTouch && (
          <>
            <Divider />
            <CommandPaletteFooter />
          </>
        )}
      </VStack>
    </InputAnchoredPopover>
  );
}
