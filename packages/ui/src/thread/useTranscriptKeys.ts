// The transcript's keyboard (docs/design-guide.md, "Lists and keyboard"): one
// tab stop, the messages its rows, and each message's own controls one step
// in.
//
// - Rows are the transcript's messages: a user message, an agent's reply
//   (with its "Worked for" line and tool calls), a notice, the running
//   turn's line. ↑ ↓ move between them, Home / End to the first and the
//   latest, PgUp / PgDn a screenful, each scrolled into view.
// - → or Enter on a message steps into its controls: tool-call rows, "Show
//   more", a footer's Copy and Retry, Preview / Open. ↑ ↓ move between them
//   (past the last, on to the next message), Home / End to the first and
//   last; ← or Esc goes back to the message. None of them is a tab stop.
// - Tab enters at the message focused last when it's in view, else the
//   latest one in view, so scrolling up and tabbing in starts where you are.
//   Links, chips and code blocks inside a message are its content and keep
//   their own stops; Esc from one goes back to its message.
// - Moves go by row index, not by what's rendered: a row the virtualizer
//   hasn't rendered is scrolled to (`scrollToIndex`) and focused once it's
//   in. If the focused row is scrolled away and unmounted, focus moves to
//   a row in view instead of being lost.
//
// Rows carry `data-transcript-row` (their key, from `rowProps`); a control
// spreads `transcriptControl`, and an Astryx `ChatToolCalls` spreads
// `transcriptToolRows` (its rows are `role="button"` divs it renders).

import type {
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  RefObject,
} from "react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { COMPOSER_INSET_VAR } from "./composerInset";

export const transcriptControl = { "data-transcript-control": "" } as const;
export const transcriptToolRows = { "data-transcript-tool-rows": "" } as const;

const ROW_SELECTOR = "[data-transcript-row]";
const CONTROL_SELECTOR =
  '[data-transcript-control], [data-transcript-tool-rows] > div > [role="button"]';
// Keys inside these belong to them.
const OWN_KEYS_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [role="menu"], [role="dialog"], [role="listbox"]';
// Room kept above a row scrolled into view: the top fade's height.
const EDGE = 32;

export interface TranscriptKeysOptions {
  // Every row's key, in order, rendered or not.
  keys: readonly string[];
  viewportRef: RefObject<HTMLElement | null>;
  scrollToIndex: (index: number, align: "start" | "end") => void;
  indexAtOffset: (offset: number) => number | undefined;
  startOf: (index: number) => number | undefined;
}

export interface TranscriptKeys {
  rootProps: {
    ref: RefObject<HTMLDivElement | null>;
    "data-transcript": "";
    onKeyDown: (e: ReactKeyboardEvent) => void;
    onFocus: (e: ReactFocusEvent) => void;
    onBlur: (e: ReactFocusEvent) => void;
  };
  // Spread onto each row's element.
  rowProps: (key: string) => {
    "data-transcript-row": string;
    tabIndex: -1;
  };
}

function rowOf(el: Element | null): HTMLElement | null {
  return el?.closest<HTMLElement>(ROW_SELECTOR) ?? null;
}

// The last row in view, if any is.
function lastInView(
  rows: readonly HTMLElement[],
  viewport: HTMLElement,
): HTMLElement | undefined {
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row && isInView(row, viewport)) return row;
  }
  return undefined;
}

function isControl(el: Element): boolean {
  return el.matches(CONTROL_SELECTOR);
}

// The visible band of the viewport: below the top fade, above the composer
// floating over its bottom.
function visibleBand(viewport: HTMLElement): { top: number; bottom: number } {
  const rect = viewport.getBoundingClientRect();
  const inset =
    Number.parseFloat(
      getComputedStyle(viewport).getPropertyValue(COMPOSER_INSET_VAR),
    ) || 0;
  return { top: rect.top + EDGE, bottom: rect.bottom - inset };
}

function isInView(el: HTMLElement, viewport: HTMLElement): boolean {
  const band = visibleBand(viewport);
  const rect = el.getBoundingClientRect();
  return rect.bottom > band.top && rect.top < band.bottom;
}

// Scrolls just enough to show `el`: its top if it's taller than the view.
function reveal(el: HTMLElement, viewport: HTMLElement): void {
  const band = visibleBand(viewport);
  const rect = el.getBoundingClientRect();
  if (rect.top < band.top || rect.height > band.bottom - band.top) {
    viewport.scrollTop += rect.top - band.top;
  } else if (rect.bottom > band.bottom) {
    viewport.scrollTop += rect.bottom - band.bottom;
  }
}

function focusIn(el: HTMLElement, viewport: HTMLElement | null): void {
  el.focus({ preventScroll: true });
  if (viewport) reveal(el, viewport);
}

export function useTranscriptKeys({
  keys,
  viewportRef,
  scrollToIndex,
  indexAtOffset,
  startOf,
}: TranscriptKeysOptions): TranscriptKeys {
  const rootRef = useRef<HTMLDivElement | null>(null);
  // The row focus is on, or was last.
  const current = useRef<string | null>(null);
  const isInside = useRef(false);
  // A row moved to before it was rendered: focused once it is.
  const pending = useRef<string | null>(null);
  // Read by the listeners set up once.
  const keysRef = useRef(keys);

  // This transcript's own rows and controls (a transcript nested in another
  // keeps its own).
  const own = <T extends Element>(list: NodeListOf<T>): T[] =>
    Array.from(list).filter(
      (el) => el.closest("[data-transcript]") === rootRef.current,
    );
  const rows = (): HTMLElement[] => {
    const root = rootRef.current;
    return root ? own(root.querySelectorAll<HTMLElement>(ROW_SELECTOR)) : [];
  };
  const controlsIn = (row: HTMLElement) =>
    Array.from(row.querySelectorAll<HTMLElement>(CONTROL_SELECTOR)).filter(
      (el) => rowOf(el) === row,
    );
  const rowElement = (key: string) =>
    rows().find((el) => el.dataset.transcriptRow === key);

  // Where Tab comes in: the current row if it's in view, else the latest
  // row in view. Every other row and every control is out of the tab order.
  const placeStops = () => {
    const root = rootRef.current;
    const viewport = viewportRef.current;
    if (!root || !viewport) return;
    const all = rows();
    const active = document.activeElement;
    let stop: HTMLElement | undefined;
    const focusedRow = root.contains(active) ? rowOf(active) : null;
    if (focusedRow) stop = focusedRow;
    else {
      const last = all.find(
        (el) => el.dataset.transcriptRow === current.current,
      );
      if (last && isInView(last, viewport)) stop = last;
      else stop = lastInView(all, viewport) ?? all[all.length - 1];
    }
    for (const el of all) {
      const index = el === stop ? "0" : "-1";
      if (el.getAttribute("tabindex") !== index) {
        el.setAttribute("tabindex", index);
      }
    }
    for (const el of own(
      root.querySelectorAll<HTMLElement>(CONTROL_SELECTOR),
    )) {
      if (el.getAttribute("tabindex") !== "-1")
        el.setAttribute("tabindex", "-1");
    }
  };

  // After every change to the rows: focus a pending row once it's in, keep
  // focus from being lost with an unmounted row, and re-place the stops.
  const sync = () => {
    const viewport = viewportRef.current;
    if (pending.current !== null) {
      const el = rowElement(pending.current);
      if (el) {
        pending.current = null;
        focusIn(el, viewport);
      }
    } else if (isInside.current) {
      const active = document.activeElement;
      const isLost =
        active == null || active === document.body || !active.isConnected;
      if (isLost && viewport) {
        const inView = lastInView(rows(), viewport);
        if (inView) inView.focus({ preventScroll: true });
      }
    }
    placeStops();
  };

  const syncRef = useRef(sync);
  const placeRef = useRef(placeStops);
  useLayoutEffect(() => {
    keysRef.current = keys;
    syncRef.current = sync;
    placeRef.current = placeStops;
    sync();
  });

  // Rows that change on their own (a memo'd row expanding, a tool row's
  // detail opening) don't re-render the transcript; scrolling away from the
  // current row moves where Tab comes in.
  useEffect(() => {
    const root = rootRef.current;
    const viewport = viewportRef.current;
    if (!root || !viewport) return;
    // Batched by the browser: one call per task, however much a streamed
    // chunk changed.
    const observer = new MutationObserver(() => syncRef.current());
    observer.observe(root, { childList: true, subtree: true });
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!root.contains(document.activeElement)) placeRef.current();
      });
    };
    viewport.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      viewport.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [viewportRef]);

  const goTo = (index: number, align: "start" | "end") => {
    const all = keysRef.current;
    const clamped = Math.max(0, Math.min(all.length - 1, index));
    const key = all[clamped];
    if (key === undefined) return;
    const el = rowElement(key);
    if (el) {
      focusIn(el, viewportRef.current);
      return;
    }
    pending.current = key;
    scrollToIndex(clamped, align);
  };

  // A screenful up or down from row `from`.
  const pageFrom = (from: number, direction: 1 | -1): number => {
    const viewport = viewportRef.current;
    const start = startOf(from);
    if (!viewport || start === undefined) return from + direction;
    const target = indexAtOffset(start + direction * viewport.clientHeight);
    if (target === undefined) return direction > 0 ? keys.length - 1 : 0;
    return target === from ? from + direction : target;
  };

  const onRowKey = (e: ReactKeyboardEvent, row: HTMLElement): boolean => {
    const at = keysRef.current.indexOf(row.dataset.transcriptRow ?? "");
    switch (e.key) {
      case "ArrowDown":
        goTo(at + 1, "end");
        return true;
      case "ArrowUp":
        goTo(at - 1, "start");
        return true;
      case "Home":
        goTo(0, "start");
        return true;
      case "End":
        goTo(keysRef.current.length - 1, "end");
        return true;
      case "PageDown":
        goTo(pageFrom(at, 1), "start");
        return true;
      case "PageUp":
        goTo(pageFrom(at, -1), "start");
        return true;
      case "ArrowRight":
      case "Enter": {
        const first = controlsIn(row)[0];
        if (first) focusIn(first, viewportRef.current);
        return first !== undefined || e.key === "ArrowRight";
      }
      default:
        return false;
    }
  };

  const onControlKey = (
    e: ReactKeyboardEvent,
    control: HTMLElement,
    row: HTMLElement,
  ): boolean => {
    const controls = controlsIn(row);
    const at = controls.indexOf(control);
    const viewport = viewportRef.current;
    switch (e.key) {
      case "ArrowDown": {
        const next = controls[at + 1];
        if (next) focusIn(next, viewport);
        else onRowKey(e, row);
        return true;
      }
      case "ArrowUp": {
        const previous = controls[at - 1];
        focusIn(previous ?? row, viewport);
        return true;
      }
      case "Home":
      case "End": {
        const target =
          e.key === "Home" ? controls[0] : controls[controls.length - 1];
        if (target) focusIn(target, viewport);
        return true;
      }
      case "ArrowLeft":
      case "Escape":
        focusIn(row, viewport);
        return true;
      default:
        return false;
    }
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    const root = rootRef.current;
    const target = e.target as HTMLElement;
    if (
      e.defaultPrevented ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.shiftKey ||
      !root ||
      target.closest("[data-transcript]") !== root ||
      target.closest(OWN_KEYS_SELECTOR)
    ) {
      return;
    }
    const row = rowOf(target);
    if (!row) return;
    let isHandled = false;
    if (target === row) isHandled = onRowKey(e, row);
    else if (isControl(target)) isHandled = onControlKey(e, target, row);
    // Content (a link, a chip, a code block's button): Esc back to its row.
    else if (e.key === "Escape") {
      focusIn(row, viewportRef.current);
      isHandled = true;
    }
    if (isHandled) e.preventDefault();
  };

  const onFocus = (e: ReactFocusEvent) => {
    const row = rowOf(e.target as Element);
    if (!row || row.closest("[data-transcript]") !== rootRef.current) return;
    current.current = row.dataset.transcriptRow ?? null;
    isInside.current = true;
    // Focus landed (on the pending row, or wherever the user put it).
    pending.current = null;
    placeStops();
  };

  const onBlur = (e: ReactFocusEvent) => {
    const next = e.relatedTarget as Node | null;
    if (next) {
      if (!rootRef.current?.contains(next)) {
        isInside.current = false;
        pending.current = null;
      }
      return;
    }
    // Focus that went nowhere: a row unmounting (`sync` finds focus a new
    // one) or a click on something unfocusable (it has left).
    const from = e.target as Element;
    window.setTimeout(() => {
      if (
        from.isConnected &&
        !rootRef.current?.contains(document.activeElement)
      ) {
        isInside.current = false;
      }
    }, 0);
  };

  return {
    rootProps: {
      ref: rootRef,
      "data-transcript": "",
      onKeyDown,
      onFocus,
      onBlur,
    },
    rowProps: (key) => ({ "data-transcript-row": key, tabIndex: -1 }),
  };
}
