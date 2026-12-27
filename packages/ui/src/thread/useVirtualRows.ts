import {
  elementScroll,
  measureElement as measureElementSize,
  observeElementOffset,
  observeElementRect,
  type VirtualItem,
  Virtualizer,
  type VirtualizerOptions,
} from "@tanstack/virtual-core";
import {
  type RefObject,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";

// A list that's scrollable end to end but only renders the rows near the
// view (`@tanstack/virtual-core`), for transcripts thousands of messages
// long. The rows stay in normal flow: the caller renders `items` between two
// spacers (`before`/`after`), so the list's own flex gap still spaces them —
// pass that gap as `gap` so the virtualizer's positions match it.
//
// Not `@tanstack/react-virtual`'s `useVirtualizer`: it returns one mutable
// object whose `getVirtualItems()` the React Compiler would memoize on that
// object's (never changing) identity, so the rows would go stale. Here a
// change bumps a version read through `useSyncExternalStore`, and the window
// is read through `readWindow`, whose arguments are everything it depends on.
//
// When rows above the view change height (measured for the first time, a
// code block settling), the virtualizer moves the scroll position by as much,
// so what's being read stays put — the scroll anchoring WebKit doesn't have.

export interface VirtualRowsOptions {
  count: number;
  getItemKey: (index: number) => string;
  estimateSize: (index: number) => number;
  /** The list's gap between rows, in px. */
  gap: number;
  /** Rows can be put before the first one: what's in view then stays there. */
  growsAtStart?: boolean;
  /** Called with each row's measured height, by key. */
  onMeasured?: (key: string, size: number) => void;
}

export interface VirtualRows {
  items: VirtualItem<string>[];
  /** Space for the unrendered rows above / below `items`. */
  before: number;
  after: number;
  /** A ref callback for each rendered row's element. */
  measureRow: (el: HTMLElement | null) => void;
  /** Scrolls row `index` into view, rendering it (keyboard moves to it). */
  scrollToIndex: (index: number, align: "start" | "end") => void;
  /** The row at `offset` px from the list's top. */
  indexAtOffset: (offset: number) => number | undefined;
  /** Where row `index` starts, in px from the list's top. */
  startOf: (index: number) => number | undefined;
}

// How many rows past the view are rendered either way, so a scroll doesn't
// show blank space before the next ones are in.
const OVERSCAN = 4;

type Instance = Virtualizer<HTMLElement, HTMLElement, string>;

function createVersion() {
  let version = 0;
  const listeners = new Set<() => void>();
  return {
    get: () => version,
    bump: () => {
      version++;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

function fullOptions(
  options: VirtualRowsOptions,
  viewportRef: RefObject<HTMLElement | null>,
  onChange: () => void,
): VirtualizerOptions<HTMLElement, HTMLElement, string> {
  const { onMeasured, growsAtStart, ...rest } = options;
  return {
    ...rest,
    anchorTo: growsAtStart ? "end" : "start",
    getScrollElement: () => viewportRef.current,
    observeElementRect,
    observeElementOffset,
    scrollToFn: elementScroll,
    overscan: OVERSCAN,
    // Until the viewport is measured, assume it's the window's height, so the
    // first render already has a screenful of rows rather than one.
    initialRect: { width: 0, height: window.innerHeight },
    // A transcript opens at its end (`useStickToEnd` scrolls it there).
    initialOffset: (instance) =>
      Math.max(0, instance.getTotalSize() - window.innerHeight),
    measureElement: (el, entry, instance) => {
      const size = measureElementSize(el, entry, instance);
      const index = instance.indexFromElement(el);
      if (onMeasured && index < instance.options.count) {
        onMeasured(instance.options.getItemKey(index), size);
      }
      return size;
    },
    onChange,
  };
}

// Applies `options` and reads the rows to render. A plain function of
// everything that changes its result, so the React Compiler can memoize it.
function readWindow(
  instance: Instance,
  options: VirtualizerOptions<HTMLElement, HTMLElement, string>,
  _version: number,
) {
  instance.setOptions(options);
  const items = instance.getVirtualItems();
  const total = instance.getTotalSize();
  const first = items[0];
  const last = items[items.length - 1];
  const gap = options.gap ?? 0;
  return {
    items,
    // Each spacer stands in for its rows and the gaps between them; the
    // list's gap either side of the spacer itself is the one left over.
    before: first && first.index > 0 ? Math.max(0, first.start - gap) : 0,
    after:
      last && last.index < options.count - 1
        ? Math.max(0, total - last.end - gap)
        : 0,
  };
}

export function useVirtualRows(
  viewportRef: RefObject<HTMLElement | null>,
  options: VirtualRowsOptions,
): VirtualRows {
  const [version] = useState(createVersion);
  const [instance] = useState(
    () =>
      new Virtualizer<HTMLElement, HTMLElement, string>(
        fullOptions(options, viewportRef, version.bump),
      ),
  );
  const current = useSyncExternalStore(version.subscribe, version.get);
  const { items, before, after } = readWindow(
    instance,
    fullOptions(options, viewportRef, version.bump),
    current,
  );

  useLayoutEffect(() => instance._didMount(), [instance]);
  useLayoutEffect(() => {
    instance._willUpdate();
  });

  return {
    items,
    before,
    after,
    measureRow: instance.measureElement,
    scrollToIndex: (index, align) => instance.scrollToIndex(index, { align }),
    indexAtOffset: (offset) => instance.getVirtualItemForOffset(offset)?.index,
    startOf: (index) => instance.measurementsCache[index]?.start,
  };
}
