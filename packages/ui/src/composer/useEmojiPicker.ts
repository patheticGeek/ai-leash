import {
  type Emoji,
  emojiQueryAt,
  loadEmoji,
  matchEmoji,
} from "@ai-leash/core/text";
import { type RefObject, useEffect, useLayoutEffect, useState } from "react";
import type { MessageFieldHandle } from "./messageField/editor";

const NO_EMOJI: Emoji[] = [];

// The `:` emoji autocomplete: open while the caret is right after a shortcode
// being typed (`emojiQueryAt`) that matches something. Picking replaces the
// shortcode with the emoji itself.
export function useEmojiPicker(
  value: string,
  onChange: (value: string) => void,
  fieldRef: RefObject<MessageFieldHandle | null>,
) {
  const [emoji, setEmoji] = useState(NO_EMOJI);
  const [caret, setCaret] = useState(0);
  // Where the `:` of the dismissed menu is.
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [index, setIndex] = useState(0);
  // Where the caret goes once the picked emoji is in the text.
  const [placeAt, setPlaceAt] = useState<number | null>(null);

  // Clicks, arrow keys and focus move the caret without a change (typing goes
  // through `syncCaret`). Re-run every render: the field comes and goes
  // with the permission prompt.
  useEffect(() => {
    const el = fieldRef.current;
    if (!el) return;
    const sync = () => setCaret(el.selectionStart);
    const events = ["select", "keyup", "click", "focus"] as const;
    for (const e of events) el.addEventListener(e, sync);
    return () => {
      for (const e of events) el.removeEventListener(e, sync);
    };
  });

  useLayoutEffect(() => {
    if (placeAt === null) return;
    const el = fieldRef.current;
    el?.focus();
    el?.setSelectionRange(placeAt, placeAt);
    setPlaceAt(null);
  }, [placeAt, fieldRef]);

  const query = emojiQueryAt(value, caret);
  const start = query?.start ?? null;
  const name = query?.name;

  const isNeeded = query !== null && emoji.length === 0;
  useEffect(() => {
    if (!isNeeded) return;
    let isCurrent = true;
    loadEmoji().then(
      (all) => {
        if (isCurrent) setEmoji(all);
      },
      // No menu this time.
      (error: unknown) => console.error("Couldn't load the emoji", error),
    );
    return () => {
      isCurrent = false;
    };
  }, [isNeeded]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: name is a trigger-only dep — a new query starts the highlight at the top again
  useEffect(() => {
    setIndex(0);
  }, [name]);
  // A dismissal only holds for the `:` it was made at.
  useEffect(() => {
    if (start === null) setDismissed(null);
  }, [start]);

  const matches =
    query && query.start !== dismissed ? matchEmoji(emoji, query) : NO_EMOJI;

  function accept(picked: Emoji) {
    if (!query) return;
    const after = value.slice(caret);
    const inserted = picked.emoji + (/^\s/.test(after) ? "" : " ");
    const at = query.start + inserted.length;
    onChange(value.slice(0, query.start) + inserted + after);
    setCaret(at);
    setPlaceAt(at);
  }

  return {
    matches,
    showPopover: matches.length > 0,
    activeIndex: Math.min(index, matches.length - 1),
    setActiveIndex: setIndex,
    accept,
    dismiss: () => setDismissed(start),
    /** The caret after a keystroke, from the field's change handler. */
    syncCaret: (next: string) =>
      setCaret(fieldRef.current?.selectionStart ?? next.length),
  };
}
