import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

// How close (px) to the bottom still counts as "at the end".
const END_THRESHOLD = 8;
// How long after a wheel/key/touch a scroll-up is still attributed to the
// user — long enough to cover the first scroll event of a smooth wheel step.
const INTENT_MS = 300;
const UP_KEYS = new Set(["ArrowUp", "PageUp", "Home"]);

// Keeps a scroll container pinned to its end while its content grows, until
// the user scrolls up; scrolling back down to the end pins it again. Returns
// refs for the scrolling viewport and its content, `stick()` to re-pin
// and jump to the end (sending a message, the "Latest" button), `isStuck()`
// (whether it's following the end right now, read in effects), and `atEnd`
// — a store of whether the viewport currently shows its end, which the
// "Latest" button reads with `useAtEnd` (it hides while it does). A store
// rather than state so that scrolling past the end's threshold re-renders
// only that button, not the whole transcript that called this hook.
//
// Replaces the message scroller's own `autoScroll`, which stops following on
// *any* wheel/touch/scroll key — wheeling inside a nested scroller (a tool
// output box, a wide code block) or wheeling down while already at the end —
// and only re-pins on a scroll event that happens to land at the end, so a
// growing transcript would slip out from under it. Here only an actual
// upward move of the viewport made by the user unpins, and following happens
// in a `ResizeObserver` callback (after layout, before paint) so there's no
// one-frame lag behind each streamed chunk.
//
// Not `use-stick-to-bottom` (checked in Task 133): its ResizeObserver callback
// only schedules the scroll, in a `requestAnimationFrame`, so each streamed
// chunk paints one frame before the view follows; and its "at bottom" is a
// fixed 70px band rather than the end.
export function useStickToEnd<
  V extends HTMLElement = HTMLDivElement,
  C extends HTMLElement = HTMLDivElement,
>() {
  const viewportRef = useRef<V>(null);
  const contentRef = useRef<C>(null);
  const stuck = useRef(true);
  const [atEnd] = useState(createFlag);

  const stick = useCallback(() => {
    stuck.current = true;
    const viewport = viewportRef.current;
    if (viewport) viewport.scrollTop = viewport.scrollHeight;
  }, []);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return;

    let lastTop = viewport.scrollTop;
    let intentUntil = 0;
    let pointerHeld = false;
    let catchUp = 0;
    let intentFrame = 0;
    // While the user is mid-gesture, don't yank the view back to the end
    // before their scroll-up has had a chance to register as one.
    const userScrolling = () => pointerHeld || performance.now() < intentUntil;
    // Where the viewport is now, as `onScroll` sees it. Also run before
    // following: a scroll's event is only dispatched at the next rendering
    // step, so a timer or ResizeObserver callback can run between the user's
    // scroll-up and its event, and must not pin the view back over it.
    const noteScroll = () => {
      const top = viewport.scrollTop;
      const distance = viewport.scrollHeight - viewport.clientHeight - top;
      atEnd.set(distance <= END_THRESHOLD);
      if (distance <= END_THRESHOLD) stuck.current = true;
      // A scroll-up with no user input behind it is the browser clamping
      // after content shrank — not a reason to stop following.
      else if (top < lastTop && userScrolling()) stuck.current = false;
      lastTop = top;
    };
    const follow = () => {
      noteScroll();
      if (stuck.current && !userScrolling()) {
        viewport.scrollTop = viewport.scrollHeight;
        lastTop = viewport.scrollTop;
      }
    };
    // A resize skipped mid-gesture is caught up on once the gesture ends,
    // in case it was the last one (the reply finished meanwhile). The
    // window is counted from the next frame, not from the input: a long
    // main-thread task in between (a transcript re-rendering as images
    // load, measured at ~250ms per pass in a long thread) used to use up the
    // whole window before the scroll-up's event was even dispatched, so it
    // didn't count as the user's and the view was pinned back to the end.
    const markIntent = () => {
      intentUntil = Number.POSITIVE_INFINITY;
      window.clearTimeout(catchUp);
      cancelAnimationFrame(intentFrame);
      intentFrame = requestAnimationFrame(() => {
        intentUntil = performance.now() + INTENT_MS;
        catchUp = window.setTimeout(follow, INTENT_MS + 16);
      });
    };

    const onScroll = noteScroll;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) markIntent();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (UP_KEYS.has(e.key) || (e.key === " " && e.shiftKey)) markIntent();
    };
    // Scrollbar drags and text-selection auto-scroll.
    const onPointerDown = () => {
      pointerHeld = true;
    };
    const onPointerUp = () => {
      if (!pointerHeld) return;
      pointerHeld = false;
      follow();
    };
    const observer = new ResizeObserver(follow);
    observer.observe(viewport);
    // The border box, not the default content box: room left at the end as
    // padding (the thread's floating composer, `COMPOSER_INSET_VAR`) grows
    // when the composer does, and that must follow the end too, or the last
    // lines slide under the composer.
    observer.observe(content, { box: "border-box" });
    // At the end from the start, not only once the observer first reports:
    // a virtualized list (`useVirtualRows`, whose own layout effects run
    // after this one) reads the scroll position when it mounts, and would
    // otherwise render the rows at the top for one pass first.
    follow();

    viewport.addEventListener("scroll", onScroll, { passive: true });
    viewport.addEventListener("wheel", onWheel, { passive: true });
    viewport.addEventListener("touchmove", markIntent, { passive: true });
    viewport.addEventListener("keydown", onKeyDown);
    viewport.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      observer.disconnect();
      window.clearTimeout(catchUp);
      cancelAnimationFrame(intentFrame);
      viewport.removeEventListener("scroll", onScroll);
      viewport.removeEventListener("wheel", onWheel);
      viewport.removeEventListener("touchmove", markIntent);
      viewport.removeEventListener("keydown", onKeyDown);
      viewport.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [atEnd]);

  const isStuck = useCallback(() => stuck.current, []);

  return { viewportRef, contentRef, stick, isStuck, atEnd };
}

// A boolean that components can subscribe to (`useAtEnd`), set from event
// handlers without re-rendering whoever owns it.
export interface Flag {
  get: () => boolean;
  set: (value: boolean) => void;
  subscribe: (listener: () => void) => () => void;
}

function createFlag(): Flag {
  let value = true;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      if (next === value) return;
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

// Whether `useStickToEnd`'s viewport shows its end, as state of the
// component that calls this (and only that one).
export function useAtEnd(flag: Flag): boolean {
  return useSyncExternalStore(flag.subscribe, flag.get);
}
