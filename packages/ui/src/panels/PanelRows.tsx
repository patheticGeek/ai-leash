// The side panel's record rows (Sub-agents, Actions, the file search): a list
// of compact two-line Astryx `Item`s on `useRowList` + `RowFrame`, so the
// list is one tab stop, the arrows move inside it, and a row's buttons are in
// its menu too (docs/design-guide.md, "Lists and keyboard").

import { Item } from "@astryxdesign/core/Item";
import { VStack } from "@astryxdesign/core/Stack";
import {
  borderVars,
  colorVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, type Ref, useImperativeHandle } from "react";
import { RowFrame } from "../primitives/RowFrame";
import { type RowAction, rowFocusStyles } from "../primitives/rowActions";
import { type RowListHandle, useRowList } from "../primitives/useRowList";

const styles = stylex.create({
  padded: { padding: spacingVars["--spacing-2"] },
  divided: {
    borderBlockEndWidth: borderVars["--border-width"],
    borderBlockEndStyle: "solid",
    borderBlockEndColor: colorVars["--color-border"],
  },
});

export interface PanelRow {
  id: string;
  // The row's text: its accessible name and what typeahead matches.
  label: string;
  // What the first line shows, when it's more than `label`.
  title?: ReactNode;
  // The second line.
  description?: ReactNode;
  startContent?: ReactNode;
  endContent?: ReactNode;
  actions?: readonly RowAction[];
  menuLabel?: string;
  // Can't be activated, for now: `description` says why.
  isDisabled?: boolean;
  // An HTML drag source; the owner handles the drag on a container around
  // the list, reading the row with `rowIdAt`.
  isDraggable?: boolean;
}

export interface PanelRowsProps {
  label: string;
  rows: readonly PanelRow[];
  onActivate: (id: string) => void;
  selectedId?: string | null;
  menuLabel?: string;
  // Dividers and an inset, as the panel's lists have; off inside a view
  // with padding of its own.
  isInset?: boolean;
  ref?: Ref<RowListHandle>;
}

export function PanelRows({
  label,
  rows,
  onActivate,
  selectedId,
  menuLabel = "Options",
  isInset = true,
  ref,
}: PanelRowsProps) {
  const list = useRowList({
    ids: rows.map((row) => row.id),
    selectedId,
    selection: "selected",
    onActivate,
  });
  useImperativeHandle(ref, () => ({ focusRow: list.focusRow }), [
    list.focusRow,
  ]);
  return (
    <VStack
      {...list.listProps}
      aria-label={label}
      xstyle={isInset && styles.padded}
    >
      {rows.map((row, index) => (
        <RowFrame
          key={row.id}
          rowId={row.id}
          menuLabel={row.menuLabel ?? menuLabel}
          actions={row.actions}
        >
          {({ actions, revealProps }) => (
            <Item
              {...revealProps}
              {...list.getRowProps(row.id, {
                label: row.label,
                posInSet: index + 1,
                setSize: rows.length,
                hasMenu: (row.actions?.length ?? 0) > 0,
                isDisabled: row.isDisabled,
              })}
              density="compact"
              xstyle={[
                rowFocusStyles.ring,
                isInset && index < rows.length - 1 && styles.divided,
              ]}
              draggable={row.isDraggable}
              isSelected={row.id === selectedId}
              isDisabled={row.isDisabled}
              startContent={row.startContent}
              label={row.title ?? row.label}
              description={row.description}
              endContent={
                row.endContent || actions ? (
                  <>
                    {row.endContent}
                    {actions}
                  </>
                ) : undefined
              }
              onClick={() => {
                if (!row.isDisabled) onActivate(row.id);
              }}
            />
          )}
        </RowFrame>
      ))}
    </VStack>
  );
}
