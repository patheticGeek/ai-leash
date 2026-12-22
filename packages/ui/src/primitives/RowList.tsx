// A list of rows as one tab stop (a `listbox` of `option`s): ↑↓ Home End
// PgUp PgDn, typeahead, Enter to open, Shift+F10 / the Menu key for the row's
// menu, Esc back to the row. Each row is an Astryx `SideNavItem` (the nav
// panel's look) with its actions in `RowFrame`: one `actions` list, the
// `isInline` ones also shown as buttons, all of them in the menu. See
// docs/design-guide.md, "Lists and keyboard".
//
// Rows are keyed by id: a re-render keeps focus on the same row, and when the
// focused row is removed focus moves to the next one (else the previous).
// After a dialog a row's menu opened closes, Astryx's focus return puts focus
// back on the row; for any other way back, call `focusRow(id)` on the `ref`.
//
// Rows that aren't a `SideNavItem` (two-line rows, cards) use `useRowList`
// and `RowFrame` directly.

import { SideNavItem } from "@astryxdesign/core/SideNav";
import { VStack } from "@astryxdesign/core/Stack";
import type { LucideIcon } from "lucide-react";
import { type ReactNode, type Ref, useImperativeHandle } from "react";
import { RowFrame } from "./RowFrame";
import type { RowAction } from "./rowActions";
import {
  type RowListHandle,
  type RowListSelection,
  useRowList,
} from "./useRowList";

export interface RowListRow {
  id: string;
  // The row's text, its accessible name and what typeahead matches.
  label: string;
  icon?: LucideIcon;
  // Passive content at the row's end: a status, an age, a count.
  endContent?: ReactNode;
  actions?: readonly RowAction[];
  hoverCard?: ReactNode;
  isDisabled?: boolean;
}

export interface RowListProps {
  // The list's accessible name ("Threads").
  label: string;
  rows: readonly RowListRow[];
  selectedId?: string | null;
  // `current` (default) for navigation, `selected` for a picker.
  selection?: RowListSelection;
  // Enter, Space or a click.
  onActivate?: (id: string) => void;
  // Names each row's menu and ⋯ ("Thread options").
  menuLabel?: string;
  hasPaging?: boolean;
  ref?: Ref<RowListHandle>;
}

export function RowList({
  label,
  rows,
  selectedId,
  selection = "current",
  onActivate,
  menuLabel = "Options",
  hasPaging = true,
  ref,
}: RowListProps) {
  const list = useRowList({
    ids: rows.map((row) => row.id),
    selectedId,
    selection,
    onActivate,
    hasPaging,
  });
  useImperativeHandle(ref, () => ({ focusRow: list.focusRow }), [
    list.focusRow,
  ]);
  return (
    <VStack {...list.listProps} aria-label={label}>
      {rows.map((row, index) => (
        <RowFrame
          key={row.id}
          rowId={row.id}
          menuLabel={menuLabel}
          actions={row.actions}
          hoverCard={row.hoverCard}
        >
          {({ actions, revealProps }) => (
            <SideNavItem
              {...revealProps}
              {...list.getRowProps(row.id, {
                label: row.label,
                posInSet: index + 1,
                setSize: rows.length,
                isDisabled: row.isDisabled,
                hasMenu: (row.actions?.length ?? 0) > 0,
              })}
              label={row.label}
              icon={row.icon}
              isSelected={row.id === selectedId}
              isDisabled={row.isDisabled}
              endContent={row.endContent}
              actions={actions}
              onClick={() => onActivate?.(row.id)}
            />
          )}
        </RowFrame>
      ))}
    </VStack>
  );
}
