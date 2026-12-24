import { createOverlayWatch } from "@ai-leash/ui/primitives";
import { type RefObject, useEffect } from "react";
import { hideBrowserPage, placeBrowserPage } from "../../lib/browserPages";

// Keeps the tab's page over `boxRef`'s box while the view is on screen, and
// out of the way of what the app draws there. Measured every frame, since a
// box moves without anything telling it so (a divider dragged, the nav panel
// folding, the tab carried to the other area); only a change is sent. The
// view's effects are torn down whenever its tab goes off screen
// (`pauseWhenHidden`), which hides the page.
export function usePagePlacement(
  tabId: string,
  boxRef: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    const overlays = createOverlayWatch();
    let frame = 0;

    function place(now: number) {
      const box = boxRef.current?.getBoundingClientRect();
      const isShown = !!box && box.width > 0 && box.height > 0;
      placeBrowserPage(tabId, {
        isShown,
        isCovered: isShown && overlays.covers(box, now),
        bounds: isShown
          ? { x: box.x, y: box.y, width: box.width, height: box.height }
          : null,
      });
    }
    function onFrame(now: number) {
      place(now);
      frame = requestAnimationFrame(onFrame);
    }

    place(performance.now());
    frame = requestAnimationFrame(onFrame);
    // A resize is seen in the frame it happens in, not the one after.
    const observer = new ResizeObserver(() => place(performance.now()));
    if (boxRef.current) observer.observe(boxRef.current);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      hideBrowserPage(tabId);
    };
  }, [tabId, boxRef]);
}
