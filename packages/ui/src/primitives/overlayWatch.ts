// Finds what the app draws over a rectangle. The Browser tab's page is a
// native view above all HTML, so while a menu, dialog, tooltip, toast or drag
// preview is over it, the app shows a picture of the page and hides the view
// (docs/design-guide.md, "Native views").
//
// One detector for all of them, by how they're drawn rather than by
// component: Astryx opens every layer as a popover or a `<dialog>` in the
// browser's top layer, and the few things of our own that float with
// `position: fixed` carry `floatingLayer`. A layer still counts while it
// fades out, when it's no longer "open".

/** Spread on something of our own that floats over the app without being in
 * the top layer: a drag preview, a floating panel. */
export const floatingLayer = { "data-floating-layer": "" } as const;

export type Box = Pick<DOMRect, "left" | "top" | "right" | "bottom">;

export interface OverlayWatch {
  /** Whether something is drawn over `box`, or was a moment ago. To be asked
   * once a frame: a layer that closes is followed from while it was open.
   * `now` is the frame's time in ms. */
  covers: (box: Box, now: number) => boolean;
}

// How long the page stays away after the last layer went: moving from one
// menu or tooltip to the next shouldn't flash it.
const SETTLE_MS = 100;

const DIALOG = "dialog[open]";
const POPOVER = ":popover-open";
const FLOATING = "[data-floating-layer]";
// The toasts' own layer spans the window; only its toasts are drawn.
const TOAST = "[data-toast-id]";

// An engine that doesn't know a selector has nothing that matches it.
function matches(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

function findAll(doc: Document, selector: string): Element[] {
  try {
    return [...doc.querySelectorAll(selector)];
  } catch {
    return [];
  }
}

const isOpen = (el: Element) =>
  matches(el, DIALOG) || matches(el, POPOVER) || matches(el, FLOATING);

const isAnimating = (el: Element) =>
  (el.getAnimations?.({ subtree: true }) ?? []).some(
    (animation) => animation.playState === "running",
  );

function isDrawn(el: Element): boolean {
  if (!el.isConnected) return false;
  const { display, visibility, opacity } = getComputedStyle(el);
  if (display === "none" || visibility === "hidden") return false;
  // Closed or see-through, it's only there for as long as it's fading.
  return (isOpen(el) && opacity !== "0") || isAnimating(el);
}

function overlaps(el: Element, box: Box): boolean {
  const { left, top, right, bottom } = el.getBoundingClientRect();
  return (
    left < right &&
    top < bottom &&
    left < box.right &&
    right > box.left &&
    top < box.bottom &&
    bottom > box.top
  );
}

export function createOverlayWatch(doc: Document = document): OverlayWatch {
  // The layers seen open and not yet gone, and whether each is modal: its
  // backdrop covers the whole window.
  const layers = new Map<Element, boolean>();
  let coveredAt = Number.NEGATIVE_INFINITY;

  function isCovered(box: Box): boolean {
    for (const selector of [DIALOG, POPOVER, FLOATING]) {
      for (const el of findAll(doc, selector)) {
        layers.set(el, matches(el, ":modal"));
      }
    }
    let covered = false;
    for (const [el, isModal] of layers) {
      if (!isDrawn(el)) {
        layers.delete(el);
        continue;
      }
      if (covered) continue;
      const toasts = [...el.querySelectorAll(TOAST)];
      covered =
        isModal ||
        (toasts.length > 0 ? toasts : [el]).some((part) => overlaps(part, box));
    }
    return covered;
  }

  return {
    covers(box, now) {
      if (isCovered(box)) coveredAt = now;
      return now - coveredAt < SETTLE_MS;
    },
  };
}
