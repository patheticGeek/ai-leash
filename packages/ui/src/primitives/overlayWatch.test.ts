import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createOverlayWatch } from "./overlayWatch";

// happy-dom has no layout, top layer or animations: each layer here says what
// it is, and `matches` and the selectors answer from that.
interface Layer {
  el: HTMLElement;
  open: boolean;
  modal?: boolean;
  isFading?: boolean;
}

const PAGE = { left: 600, top: 80, right: 1000, bottom: 700 };
let layers: Layer[] = [];
const realQuery = document.querySelectorAll;

function place(
  el: HTMLElement,
  [x, y, width, height]: [number, number, number, number],
) {
  el.getBoundingClientRect = () => new DOMRect(x, y, width, height);
}

function layer(
  tag: string,
  box: [number, number, number, number],
  options: Partial<Layer> = {},
): Layer {
  const el = document.createElement(tag);
  document.body.append(el);
  place(el, box);
  const made: Layer = { el, open: true, ...options };
  const isDialog = tag === "dialog";
  if (isDialog) el.style.display = "block";
  el.matches = ((selector: string) => {
    if (selector === "dialog[open]") return isDialog && made.open;
    if (selector === ":popover-open") return !isDialog && made.open;
    if (selector === ":modal") return made.open && !!made.modal;
    return false;
  }) as typeof el.matches;
  el.getAnimations = () =>
    made.isFading ? [{ playState: "running" } as Animation] : [];
  layers.push(made);
  return made;
}

beforeEach(() => {
  layers = [];
  document.querySelectorAll = ((selector: string) =>
    selector === "[data-floating-layer]"
      ? realQuery.call(document, selector)
      : layers
          .map((l) => l.el)
          .filter((el) => el.matches(selector))) as typeof realQuery;
});

afterEach(() => {
  document.querySelectorAll = realQuery;
  document.body.replaceChildren();
});

describe("createOverlayWatch", () => {
  it("sees a menu over the page, not one beside it", () => {
    const watch = createOverlayWatch();
    // A tooltip on the toolbar right above the page.
    layer("div", [620, 50, 60, 30]);
    expect(watch.covers(PAGE, 0)).toBe(false);
    layer("div", [620, 70, 200, 300]);
    expect(watch.covers(PAGE, 16)).toBe(true);
  });

  it("counts a modal dialog wherever it is, for its backdrop", () => {
    const watch = createOverlayWatch();
    layer("dialog", [0, 0, 300, 200], { modal: true });
    expect(watch.covers(PAGE, 0)).toBe(true);
  });

  it("counts a dialog that isn't modal by its box", () => {
    const watch = createOverlayWatch();
    layer("dialog", [0, 0, 300, 200]);
    expect(watch.covers(PAGE, 0)).toBe(false);
  });

  it("measures the toasts, not the layer they're in", () => {
    const watch = createOverlayWatch();
    const viewport = layer("div", [0, 0, 1400, 900]);
    const toast = document.createElement("div");
    toast.dataset.toastId = "1";
    viewport.el.append(toast);
    place(toast, [20, 800, 300, 60]);
    expect(watch.covers(PAGE, 0)).toBe(false);
    place(toast, [700, 600, 300, 60]);
    expect(watch.covers(PAGE, 16)).toBe(true);
  });

  it("waits for a closing layer to fade out, then a moment", () => {
    const watch = createOverlayWatch();
    const menu = layer("div", [620, 90, 200, 300]);
    expect(watch.covers(PAGE, 0)).toBe(true);
    menu.open = false;
    menu.isFading = true;
    expect(watch.covers(PAGE, 200)).toBe(true);
    menu.isFading = false;
    expect(watch.covers(PAGE, 250)).toBe(true);
    expect(watch.covers(PAGE, 299)).toBe(true);
    expect(watch.covers(PAGE, 300)).toBe(false);
  });

  it("lets go of a closed layer that's left in the page", () => {
    const watch = createOverlayWatch();
    const menu = layer("div", [620, 90, 200, 300]);
    expect(watch.covers(PAGE, 0)).toBe(true);
    // Neither open nor fading, but still laid out.
    menu.open = false;
    expect(watch.covers(PAGE, 500)).toBe(false);
  });

  it("lets go of a layer that's removed while open", () => {
    const watch = createOverlayWatch();
    const dialog = layer("dialog", [0, 0, 10, 10], { modal: true });
    expect(watch.covers(PAGE, 0)).toBe(true);
    dialog.el.remove();
    layers = [];
    expect(watch.covers(PAGE, 500)).toBe(false);
  });

  it("ignores an open layer that isn't drawn", () => {
    const watch = createOverlayWatch();
    layer("div", [620, 90, 200, 300]).el.style.display = "none";
    layer("div", [620, 90, 200, 300]).el.style.opacity = "0";
    layer("div", [620, 90, 0, 0]);
    expect(watch.covers(PAGE, 0)).toBe(false);
  });

  it("sees what floats without being in the top layer", () => {
    const watch = createOverlayWatch();
    const preview = document.createElement("div");
    preview.setAttribute("data-floating-layer", "");
    document.body.append(preview);
    place(preview, [100, 10, 120, 30]);
    expect(watch.covers(PAGE, 0)).toBe(false);
    place(preview, [650, 300, 120, 30]);
    expect(watch.covers(PAGE, 16)).toBe(true);
  });
});
