// One row's menu and secondary buttons, for every list built on `useRowList`
// (`RowList`, `TreeRows`, the board's cards, a view's own rows).
//
// A row takes ONE list of actions. Each one is in the row's menu, which the
// ⋯ button, a right-click and Shift+F10 / the Menu key all open; the ones
// marked `isInline` are also icon buttons on the row. So the keyboard reaches
// every action through the menu, and the ⋯ and inline buttons are never tab
// stops (`tabIndex={-1}`): they show while the row is hovered or focused, or
// its menu is open, and they still work with a mouse. They're `aria-hidden`
// for the same reason: the menu has them all.
//
// The menu on right-click and Shift+F10 is Astryx's `ContextMenu`: from the
// keyboard it opens at the row, and Esc (or a pick) puts focus back on the
// row. The ⋯ is a `DropdownMenu` drawn as `MoreMenu` draws its trigger (which
// can't take a tabIndex); when it closes, focus goes back to the row too.

import { ContextMenu } from "@astryxdesign/core/ContextMenu";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { HoverCard } from "@astryxdesign/core/HoverCard";
import { Icon, useIcon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, Stack } from "@astryxdesign/core/Stack";
import { sizeVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  type DragEvent,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
  useRef,
  useState,
} from "react";
import { type RowAction, rowMenuItems } from "./rowActions";
import { rowHoverCard } from "./rowHoverCard.stylex";
import { isEchoOfKeyboardMenu } from "./useRowList";

const styles = stylex.create({
  frame: { position: "relative" },
  // Holds the revealed buttons' width while they show, so the row's text
  // makes room; the buttons themselves sit at its end.
  anchor: { position: "relative", alignItems: "center" },
  anchorOpen: (count: number) => ({
    width: `calc(${count} * ${sizeVars["--size-element-sm"]})`,
    marginInlineStart: `calc(-1 * ${spacingVars["--spacing-1"]})`,
    marginInlineEnd: `calc(-1 * ${spacingVars["--spacing-1"]})`,
  }),
  end: { position: "absolute", insetInlineEnd: 0 },
  hoverCard: { maxWidth: rowHoverCard.width },
  // All the room beside the row, up to the width above, whatever is in it.
  hoverCardFixed: {
    width: stylex.firstThatWorks("stretch", "-webkit-fill-available"),
  },
});

// Spread onto the row's own focusable element (with `getRowProps`): what
// reveals the buttons. Not the frame, which in a tree also holds the row's
// children.
export interface RowRevealProps {
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onFocus: () => void;
  onBlur: () => void;
}

export interface RowFrameSlots {
  // The ⋯ and inline buttons: pass to `SideNavItem`'s `actions` (or put at
  // the row's end). Undefined when the row has no actions.
  actions: ReactNode;
  isRevealed: boolean;
  // The pointer is over the row or its buttons.
  isHovered: boolean;
  revealProps: RowRevealProps;
}

export interface RowFrameProps {
  rowId: string;
  // Names the menu and the ⋯ ("Thread options").
  menuLabel: string;
  actions?: readonly RowAction[];
  // The ⋯ shows at rest too and takes its own room (a board card), instead
  // of appearing over the row's end. Its menu still mounts on reveal only.
  isMoreAlwaysShown?: boolean;
  // Shown on hovering the row (not on focus: the menu is the keyboard's).
  hoverCard?: ReactNode;
  // The card is always the same width instead of as wide as its contents, so
  // it doesn't change from row to row.
  isHoverCardFixedWidth?: boolean;
  // Extra attributes for the row's wrapper, e.g. a drag source's.
  frameProps?: Omit<
    HTMLAttributes<HTMLElement>,
    "children" | "className" | "style" | "role"
  >;
  children: (slots: RowFrameSlots) => ReactNode;
}

export function RowFrame({
  rowId,
  menuLabel,
  actions = [],
  isMoreAlwaysShown = false,
  hoverCard,
  isHoverCardFixedWidth = false,
  frameProps,
  children,
}: RowFrameProps) {
  const frameRef = useRef<HTMLElement | null>(null);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [isContextOpen, setIsContextOpen] = useState(false);
  // The row is being dragged (`frameProps` made it a drag source): its hover
  // card stays shut, so it doesn't open over what the row is dragged onto.
  const [isDragging, setIsDragging] = useState(false);
  // The pointer is over one of this row's children (a tree's nested rows,
  // which sit inside its frame): its hover card stays shut there.
  const [isOverChildRow, setIsOverChildRow] = useState(false);
  const moreIcon = useIcon("moreHorizontal");
  const hasActions = actions.length > 0;
  const isMenuOpen = isMoreOpen || isContextOpen;
  const isRevealed = hasActions && (isHovered || isFocused || isMenuOpen);
  const inline = actions.filter((action) => action.isInline && !action.items);
  const items = rowMenuItems(actions);
  // No ⋯ when every action is a button on the row: its menu would only
  // repeat them. A right-click and the keys still open it.
  const isMoreHidden = inline.length === actions.length;

  const revealProps: RowRevealProps = {
    onMouseEnter: () => setIsHovered(true),
    onMouseLeave: () => setIsHovered(false),
    onFocus: () => setIsFocused(true),
    onBlur: () => setIsFocused(false),
  };

  // The ⋯ menu hands focus back to the ⋯ as it closes; the row should have
  // it, so the list's keys keep working.
  const onMoreOpenChange = (isOpen: boolean) => {
    setIsMoreOpen(isOpen);
    if (isOpen) return;
    window.setTimeout(() => {
      const frame = frameRef.current;
      const active = document.activeElement;
      if (!frame || !active || !frame.contains(active)) return;
      const row = frame.querySelector<HTMLElement>(
        `[data-row-id="${CSS.escape(rowId)}"]`,
      );
      // Not from a nested row, or a field the menu opened in this one. On a
      // card the ⋯ sits inside the row element itself.
      const owner = active.closest("[data-row-id]");
      if (
        row &&
        active !== row &&
        (owner === null || owner === row) &&
        !active.matches("input, textarea, [contenteditable='true']")
      ) {
        row.focus();
      }
    }, 0);
  };

  const more = isMoreHidden ? null : isRevealed ? (
    <DropdownMenu
      button={{
        label: menuLabel,
        icon: moreIcon,
        variant: "ghost",
        size: "sm",
        isIconOnly: true,
        tooltip: menuLabel,
        tabIndex: -1,
      }}
      hasChevron={false}
      alignment="end"
      items={items}
      isMenuOpen={isMoreOpen}
      onOpenChange={onMoreOpenChange}
    />
  ) : isMoreAlwaysShown ? (
    <IconButton
      variant="ghost"
      size="sm"
      tabIndex={-1}
      label={menuLabel}
      icon={moreIcon}
    />
  ) : null;

  const inlineButtons = inline.map((action) => (
    <IconButton
      key={action.id}
      variant="ghost"
      size="sm"
      tabIndex={-1}
      label={action.label}
      tooltip={action.label}
      icon={action.icon ? <Icon icon={action.icon} size="sm" /> : moreIcon}
      isDisabled={action.isDisabled}
      onClick={action.onSelect}
    />
  ));

  const buttons = hasActions ? (
    <HStack
      as="span"
      aria-hidden
      xstyle={
        !isMoreAlwaysShown && [
          styles.anchor,
          isRevealed && styles.anchorOpen(inline.length + (more ? 1 : 0)),
        ]
      }
      // A click on a button acts without taking focus from the row.
      onMouseDown={(e: MouseEvent) => e.preventDefault()}
      onMouseEnter={revealProps.onMouseEnter}
      onMouseLeave={revealProps.onMouseLeave}
      onFocus={revealProps.onFocus}
      onBlur={revealProps.onBlur}
    >
      {isMoreAlwaysShown ? (
        <>
          {isRevealed && inlineButtons}
          {more}
        </>
      ) : (
        isRevealed && (
          <HStack as="span" xstyle={styles.end}>
            {inlineButtons}
            {more}
          </HStack>
        )
      )}
    </HStack>
  ) : undefined;

  const frame = (
    <Stack
      {...frameProps}
      ref={frameRef}
      data-row-frame={rowId}
      xstyle={styles.frame}
      onDragStart={(e: DragEvent<HTMLElement>) => {
        frameProps?.onDragStart?.(e);
        setIsDragging(true);
      }}
      onDragEnd={(e: DragEvent<HTMLElement>) => {
        frameProps?.onDragEnd?.(e);
        setIsDragging(false);
      }}
      onMouseOver={(e: MouseEvent<HTMLElement>) => {
        frameProps?.onMouseOver?.(e);
        const owner = (e.target as Element).closest("[data-row-frame]");
        setIsOverChildRow(owner !== frameRef.current);
      }}
      onContextMenuCapture={(e: MouseEvent) => {
        // The browser's own menu event for the Shift+F10 `useRowList`
        // already handled.
        if (isEchoOfKeyboardMenu(e)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      {children({ actions: buttons, isRevealed, isHovered, revealProps })}
    </Stack>
  );

  const withMenu = hasActions ? (
    <ContextMenu
      label={menuLabel}
      menuWidth="auto"
      items={items}
      onOpenChange={setIsContextOpen}
    >
      {frame}
    </ContextMenu>
  ) : (
    frame
  );

  // A nested row's right-click opens its own menu only, not its parent's.
  const row = (
    <Stack onContextMenu={(e: MouseEvent) => e.stopPropagation()}>
      {withMenu}
    </Stack>
  );

  if (!hoverCard) return row;
  return (
    <HoverCard
      content={hoverCard}
      placement="end"
      alignment="start"
      delay={600}
      focusTrigger="never"
      // Only over the row itself (in a tree, not its children), and not
      // while its menu is open or it's dragged, so the card doesn't sit over
      // the menu or the drop target.
      isOpen={isMenuOpen || isOverChildRow || isDragging ? false : undefined}
      hasHoverIndication={false}
      xstyle={[
        styles.hoverCard,
        isHoverCardFixedWidth && styles.hoverCardFixed,
      ]}
    >
      {row}
    </HoverCard>
  );
}
