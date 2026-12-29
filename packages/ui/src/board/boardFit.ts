import { type RefObject, useLayoutEffect, useState } from "react";

// How much room the board's toolbar has, by the board's width (it sits in
// whichever area the Board tab is in, centre or side panel): everything
// shows (`wide`); the tools fold into one ⋯ menu (`narrow`); New task
// drops its label and the epic filter narrows (`tight`).
export type BoardFit = "wide" | "narrow" | "tight";

// Board widths, in px at the default text size, at which the next fit starts: `narrow` needs roughly
// 420px, `wide` what `wideMin` says.
const NARROW_MIN = 440;

// For the count, the filter, the tools and New task. With their names the
// tools take as much as the longest order's name needs, and some for a wider
// font.
export function wideMinFor({
  hasNames,
  hasSettings,
}: {
  hasNames: boolean;
  hasSettings: boolean;
}): number {
  if (!hasNames) return 640;
  return hasSettings ? 1040 : 900;
}

// The interface text's size, which the user can change, against the default.
function textScale(el: HTMLElement): number {
  const size = getComputedStyle(el).getPropertyValue("--font-size-base");
  return (Number.parseFloat(size) || 14) / 14;
}

export function fitForWidth(width: number, wideMin: number): BoardFit {
  if (width >= wideMin) return "wide";
  if (width >= NARROW_MIN) return "narrow";
  return "tight";
}

// The fit for the element `ref` points at, kept up to date with a
// ResizeObserver. Measuring the board rather than the toolbar's free space
// means compacting the controls never changes the width it's judged by, so
// it can't flip back and forth. A hidden board (another tab in front)
// measures 0 and keeps the fit it had.
export function useBoardFit(
  ref: RefObject<HTMLElement | null>,
  wideMin: number,
): BoardFit {
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const width = el.getBoundingClientRect().width;
      if (width > 0) setWidth(width / textScale(el));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return fitForWidth(width, wideMin);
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
