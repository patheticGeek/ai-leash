// A wrapping row of chips as one list (docs/design-guide.md, "Lists and
// keyboard"): the composer's drawers of attached files and queued messages.
// One tab stop, ← → (and ↑ ↓) between chips, Enter for what a click does,
// Delete to remove, Shift+F10 for the chip's menu. A chip keeps its own
// buttons (a `Token`'s ×, a `Thumbnail`'s) for the mouse; they're never tab
// stops, and the menu has what they do.
//
// `ChipRows` is the list; each chip's `render` wraps what it draws in a
// `ChipOption`, handing it the props it's given.

import { HStack } from "@astryxdesign/core/Stack";
import { radiusVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { RowFrame, type RowRevealProps } from "./RowFrame";
import { type RowAction, rowFocusStyles } from "./rowActions";
import { openRowMenu, type RowProps, useRowList } from "./useRowList";

const styles = stylex.create({
  // The chips flow in one line-wrapping row with what follows them.
  list: { display: "contents" },
  chip: { borderRadius: radiusVars["--radius-element"], maxWidth: "100%" },
});

export type ChipOptionProps = RowProps &
  RowRevealProps & { "aria-label": string };

export interface ChipRow {
  id: string;
  // Its accessible name, and what typeahead matches.
  label: string;
  // Its menu. The one whose `shortcut` is "Delete" also runs on that key.
  actions: readonly RowAction[];
  // Enter and Space. Without it they open the menu.
  onActivate?: () => void;
  // Draws the chip inside a `ChipOption` that takes these props.
  render: (props: ChipOptionProps) => ReactNode;
}

export interface ChipRowsProps {
  label: string;
  // Names each chip's menu ("Attachment options").
  menuLabel: string;
  rows: readonly ChipRow[];
  // What follows the chips and isn't one of them (a file still copying in).
  children?: ReactNode;
  // The list went away with focus in it (its last chip was removed): put
  // focus somewhere useful.
  onFocusLost?: () => void;
}

export function ChipOption({
  children,
  ...props
}: ChipOptionProps &
  Omit<HTMLAttributes<HTMLElement>, "className" | "style" | "role">) {
  return (
    <HStack {...props} xstyle={[styles.chip, rowFocusStyles.ring]}>
      {children}
    </HStack>
  );
}

// A chip's own buttons work by mouse only.
function dropInnerTabStops(box: HTMLElement) {
  const buttons = box.querySelectorAll<HTMLElement>(
    '[data-row-id] button, [data-row-id] [role="button"]',
  );
  for (const button of buttons) {
    if (button.closest('[role="menu"], [popover], dialog')) continue;
    if (button.getAttribute("tabindex") !== "-1") {
      button.setAttribute("tabindex", "-1");
    }
  }
}

export function ChipRows({
  label,
  menuLabel,
  rows,
  children,
  onFocusLost,
}: ChipRowsProps) {
  const ids = rows.map((row) => row.id);
  const rowOf = (id: string) => rows.find((row) => row.id === id);

  const { listProps, getRowProps } = useRowList({
    ids,
    selection: "none",
    hasPaging: false,
    onActivate: (id) => {
      const row = rowOf(id);
      if (row?.onActivate) {
        row.onActivate();
        return;
      }
      // `useRowList` has put focus on the chip by now.
      const chip = document.activeElement;
      if (row?.actions.length && chip instanceof HTMLElement) openRowMenu(chip);
    },
    onNavigate: (event: KeyboardEvent, id) => {
      const at = ids.indexOf(id);
      if (event.key === "ArrowRight") return ids[at + 1] ?? null;
      if (event.key === "ArrowLeft") return ids[at - 1] ?? null;
      if (event.key === "Delete") {
        const remove = rowOf(id)?.actions.find((a) => a.shortcut === "Delete");
        if (!remove || remove.isDisabled) return undefined;
        remove.onSelect();
        return null;
      }
      return undefined;
    },
  });

  const boxRef = useRef<HTMLDivElement>(null);
  // Chips change by themselves too (an image loads and its button appears).
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    dropInnerTabStops(box);
    const observer = new MutationObserver(() => dropInnerTabStops(box));
    observer.observe(box, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  const onFocusLostRef = useRef(onFocusLost);
  useEffect(() => {
    onFocusLostRef.current = onFocusLost;
  });
  useLayoutEffect(() => {
    const box = boxRef.current;
    return () => {
      if (box?.contains(document.activeElement)) onFocusLostRef.current?.();
    };
  }, []);

  return (
    <HStack ref={boxRef} gap={1} wrap="wrap" vAlign="start">
      <HStack
        {...listProps}
        aria-label={label}
        aria-orientation="horizontal"
        xstyle={styles.list}
      >
        {rows.map((row, index) => (
          <RowFrame
            key={row.id}
            rowId={row.id}
            menuLabel={menuLabel}
            actions={row.actions}
          >
            {({ revealProps }) =>
              row.render({
                ...revealProps,
                ...getRowProps(row.id, {
                  label: row.label,
                  posInSet: index + 1,
                  setSize: rows.length,
                  hasMenu: row.actions.length > 0,
                }),
                "aria-label": row.label,
              })
            }
          </RowFrame>
        ))}
      </HStack>
      {children}
    </HStack>
  );
}
