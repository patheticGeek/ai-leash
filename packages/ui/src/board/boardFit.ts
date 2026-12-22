import { type RefObject, useLayoutEffect, useState } from "react";

// How much room the board's toolbar has, by the board's width (it sits in
// whichever area the Board tab is in, centre or side panel): everything
// shows (`wide`); the icon tools fold into one ⋯ menu (`narrow`); New task
// drops its label and the epic filter narrows (`tight`).
export type BoardFit = "wide" | "narrow" | "tight";

// Board widths, in px, at which the next fit starts: `wide` needs roughly
// 520px for the count, the filter, three tools and New task; `narrow`
// roughly 420px.
const WIDE_MIN = 560;
const NARROW_MIN = 440;

export function fitForWidth(width: number): BoardFit {
  if (width >= WIDE_MIN) return "wide";
  if (width >= NARROW_MIN) return "narrow";
  return "tight";
}

// The fit for the element `ref` points at, kept up to date with a
// ResizeObserver. Measuring the board rather than the toolbar's free space
// means compacting the controls never changes the width it's judged by, so
// it can't flip back and forth. A hidden board (another tab in front)
// measures 0 and goes `tight` until it's shown again.
export function useBoardFit(ref: RefObject<HTMLElement | null>): BoardFit {
  const [fit, setFit] = useState<BoardFit>("wide");
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const width = el.getBoundingClientRect().width;
      if (width > 0) setFit(fitForWidth(width));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return fit;
}

// How far to scroll the board sideways to show column `index`: by whole
// columns, so the first one in view is never cut off, and no further than it
// takes. `columns` are their edges in px from the scroller's content start,
// `gutter` its padding. The browser stops at the end of the content, so the
// last columns may still not start flush.
export function scrollForColumn(
  columns: readonly { start: number; end: number }[],
  index: number,
  viewWidth: number,
  gutter: number,
): number {
  const target = columns[index];
  if (!target) return 0;
  const least = target.end + gutter - viewWidth;
  const first = columns.findIndex(
    ({ start }, i) => i === index || start - gutter >= least,
  );
  return Math.max(0, columns[first].start - gutter);
}
