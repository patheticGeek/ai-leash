import { useListFocus } from "@astryxdesign/core/hooks";
import {
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useRef,
} from "react";

// The transcript's own controls (tool-call rows, a message line's toggle and
// link, Show more, a footer's Copy and Retry) are one tab stop between them,
// however many messages there are: ↑ and ↓ move from one to the next
// (docs/design-guide.md, "Lists and keyboard"). Tab lands on the one focused
// last, else on the latest, since a transcript is read from its end. Links,
// chips and code blocks inside a message are its content and keep their own
// stops; every other key (Home, End, PgUp, PgDn) still scrolls.
//
// Built on Astryx's `useListFocus`. The rows are virtualized and rows open
// by themselves, so the stop is put right after every change to the DOM, not
// only when the transcript renders.

/** Marks a button of ours as one of the transcript's controls. */
export const transcriptControl = { "data-transcript-control": "" } as const;

/** Marks an Astryx `ChatToolCalls`, whose row is the control (it takes no
 * props of its own). */
export const transcriptToolRows = { "data-transcript-tool-rows": "" } as const;

const CONTROL_SELECTOR =
  '[data-transcript-control], [data-transcript-tool-rows] > div > [role="button"]';

export interface TranscriptFocus<T extends HTMLElement> {
  ref: RefObject<T | null>;
  onKeyDown: (e: KeyboardEvent) => void;
  onFocus: (e: FocusEvent) => void;
}

export function useTranscriptFocus<
  T extends HTMLElement,
>(): TranscriptFocus<T> {
  const { listRef, getItems, handleKeyDown } = useListFocus<T>({
    itemSelector: CONTROL_SELECTOR,
    wrap: false,
    hasHomeEnd: false,
  });
  const lastFocused = useRef<HTMLElement | null>(null);

  const placeTabStop = () => {
    const items = getItems();
    const last = lastFocused.current;
    const stop = last && items.includes(last) ? last : items[items.length - 1];
    for (const el of items) {
      const value = el === stop ? "0" : "-1";
      if (el.getAttribute("tabindex") !== value) {
        el.setAttribute("tabindex", value);
      }
    }
  };
  const placeRef = useRef(placeTabStop);
  useEffect(() => {
    placeRef.current = placeTabStop;
  });

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    placeRef.current();
    // Batched by the browser: one call per task, however much a streamed
    // chunk changed.
    const observer = new MutationObserver(() => placeRef.current());
    observer.observe(list, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [listRef]);

  return {
    ref: listRef,
    onKeyDown: (e) => {
      // Only from a control itself: elsewhere the arrows scroll, or belong
      // to whatever has focus.
      if (e.defaultPrevented || e.shiftKey) return;
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      if (!getItems().includes(e.target as HTMLElement)) return;
      handleKeyDown(e);
    },
    onFocus: (e) => {
      const target = e.target as HTMLElement;
      if (!getItems().includes(target)) return;
      lastFocused.current = target;
      placeTabStop();
    },
  };
}
