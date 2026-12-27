import type { KeyboardEvent } from "react";

/** The open one of the message box's menus (`ComposerMenu`). */
export interface OpenMenu {
  count: number;
  activeIndex: number;
  setActiveIndex: (index: number) => void;
  accept: () => void;
  dismiss: () => void;
}

/** Focus stays in the text, so a menu's keys come from there: ↑ ↓ move, Enter
 * and Tab pick, Esc closes. True if it took this one. */
export function onMenuKey(menu: OpenMenu | null, e: KeyboardEvent): boolean {
  if (!menu) return false;
  switch (e.key) {
    case "ArrowDown":
      menu.setActiveIndex(Math.min(menu.activeIndex + 1, menu.count - 1));
      break;
    case "ArrowUp":
      menu.setActiveIndex(Math.max(menu.activeIndex - 1, 0));
      break;
    case "Tab":
    case "Enter":
      menu.accept();
      break;
    case "Escape":
      menu.dismiss();
      break;
    default:
      return false;
  }
  e.preventDefault();
  return true;
}
