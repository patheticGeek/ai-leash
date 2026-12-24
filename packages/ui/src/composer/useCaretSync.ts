import { type RefObject, useEffect } from "react";

// Reports the caret when clicks, arrow keys or focus move it without a change
// to the text; typing reports its own from the field's change handler, in the
// same render as the text. While the field holds text React hasn't been told
// about yet, it reports nothing: a render then would write `value`, the old
// text, back over it. macOS autocorrect does that, firing `select` between
// changing the text and `input`. (`input` itself isn't listened to for the
// same reason: it would run before React's `onChange`.)
export function useCaretSync(
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  value: string,
  onCaret: (caret: number) => void,
) {
  // Re-run every render: the textarea comes and goes with the permission
  // prompt.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    // A textarea's own value always has plain newlines.
    const rendered = value.replace(/\r\n?/g, "\n");
    const sync = () => {
      if (el.value === rendered) onCaret(el.selectionStart);
    };
    const events = ["select", "keyup", "click", "focus"] as const;
    for (const e of events) el.addEventListener(e, sync);
    return () => {
      for (const e of events) el.removeEventListener(e, sync);
    };
  });
}
