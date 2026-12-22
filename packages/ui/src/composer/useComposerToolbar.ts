import { useListFocus } from "@astryxdesign/core/hooks";
import type { FocusEvent, KeyboardEvent } from "react";
import { COMPOSER_CONTROL_SELECTOR } from "./composerControl";

// The message box's controls (attach, the pickers, context usage, Send
// review, Queue) as one tab stop, moved between with ← → Home End: the
// WAI-ARIA toolbar pattern. Send / Stop keeps its own stop, right after. In
// the free-text model id the arrows move the caret until it's at an end.
export function useComposerToolbar() {
  const { listRef, getItems, focusItem, handleKeyDown } =
    useListFocus<HTMLDivElement>({
      itemSelector: COMPOSER_CONTROL_SELECTOR,
      orientation: "horizontal",
      hasRovingTabIndex: true,
      hasCaretGuard: true,
      wrap: false,
    });
  return {
    ref: listRef,
    onKeyDown: (e: KeyboardEvent) => {
      // Only from a control itself, not the text or a menu it opened.
      if (e.defaultPrevented || e.shiftKey) return;
      if (getItems().includes(e.target as HTMLElement)) handleKeyDown(e);
    },
    // The stop follows a click too.
    onFocus: (e: FocusEvent) => {
      const at = getItems().indexOf(e.target as HTMLElement);
      if (at >= 0) focusItem(at);
    },
  };
}
