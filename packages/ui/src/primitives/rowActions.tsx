// A row's actions, the one list a row of `RowList`, `TreeRows`, the board or
// a view's own `RowFrame` takes (see `RowFrame`): every action is in the
// row's menu, and the `isInline` ones are also buttons on the row.

import type { DropdownMenuOption } from "@astryxdesign/core/DropdownMenu";
import { Kbd } from "@astryxdesign/core/Kbd";
import { focusVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import type { LucideIcon } from "lucide-react";

export interface RowAction {
  // Unique within the row.
  id: string;
  label: string;
  icon?: LucideIcon;
  onSelect: () => void;
  // Also an icon button on the row (it stays in the menu too).
  isInline?: boolean;
  // A key that does this while the row has focus, shown in the menu, e.g.
  // "Delete". The list's owner handles the key itself.
  shortcut?: string;
  isDestructive?: boolean;
  isDisabled?: boolean;
  // Starts a new group in the menu (a divider above it).
  isSeparated?: boolean;
  // A submenu ("Move to ▸"); never inline.
  items?: readonly RowAction[];
}

// The row's actions as Astryx menu items, in order, with dividers.
export function rowMenuItems(
  actions: readonly RowAction[],
): DropdownMenuOption[] {
  const items: DropdownMenuOption[] = [];
  for (const action of actions) {
    if (action.isSeparated && items.length > 0) items.push({ type: "divider" });
    items.push({
      id: action.id,
      label: action.label,
      icon: action.icon,
      onClick: action.onSelect,
      isDisabled: action.isDisabled,
      variant: action.isDestructive ? "destructive" : undefined,
      endContent: action.shortcut ? <Kbd keys={action.shortcut} /> : undefined,
      items: action.items ? rowMenuItems(action.items) : undefined,
    });
  }
  return items;
}

// For a row that isn't an Astryx control with a ring of its own (a board's
// `Card`): Astryx's keyboard focus ring, from its focus tokens.
export const rowFocusStyles = stylex.create({
  ring: {
    outlineWidth: {
      default: "0",
      ":focus-visible": focusVars["--focus-outline-width"],
    },
    outlineStyle: {
      default: "none",
      ":focus-visible": focusVars["--focus-outline-style"],
    },
    outlineColor: {
      default: null,
      ":focus-visible": focusVars["--focus-outline-color"],
    },
    outlineOffset: {
      default: "0",
      ":focus-visible": focusVars["--focus-outline-offset"],
    },
  },
});
