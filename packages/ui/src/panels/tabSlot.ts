// Where a tab dragged over another strip would land: the slot its placeholder
// (`TabStrip`'s `placeholder`) takes.

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

// The slot among `tabs` for a pointer at (`x`, `y`): before the first tab whose
// middle is past it. Below the strip's band (over the pane's content), the end.
// `placeholder` is the one that's there now, which pushed the tabs after it
// along: they're measured as without it, so showing it doesn't move the slot.
export function slotIn(
  tabs: readonly Box[],
  placeholder: Box | null,
  x: number,
  y: number,
): number {
  const [first] = tabs;
  if (!first) return 0;
  if (y > first.top + first.height * 1.5) return tabs.length;
  return tabs.filter((tab) => {
    const isPushed = placeholder !== null && tab.left > placeholder.left;
    const left = isPushed ? tab.left - placeholder.width : tab.left;
    return x > left + tab.width / 2;
  }).length;
}

/** The slot for a pointer in the strip named `name` (`TabStrip`'s `name`): its
 * end when there's no such strip on screen. */
export function tabSlotAt(name: string, x: number, y: number): number {
  const strip = document.querySelector(`[data-tab-strip="${name}"]`);
  if (!strip) return Number.MAX_SAFE_INTEGER;
  const tabs = [...strip.querySelectorAll("[data-tab-value]")];
  const placeholder = strip.querySelector("[data-tab-placeholder]");
  return slotIn(
    tabs.map((tab) => tab.getBoundingClientRect()),
    placeholder?.getBoundingClientRect() ?? null,
    x,
    y,
  );
}
