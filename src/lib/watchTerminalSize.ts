// How long a terminal's container has to hold its size before the terminal
// is refitted to it. Refitting reflows xterm's whole buffer and redraws it,
// which takes far longer than a frame, so refitting on every frame of a pane
// drag made the drag crawl; the terminal now keeps its old size (clipped by
// its container) until the drag pauses, then snaps to the new one.
const SETTLE_MS = 120;

/**
 * Calls `refit` when `container` changes size: at once (next frame) when it
 * goes from no size to a size (a hidden tab shown), otherwise once it has
 * stopped changing for `SETTLE_MS`. Returns a function that stops watching.
 */
export function watchTerminalSize(
  container: HTMLElement,
  refit: () => void,
): () => void {
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wasEmpty = container.clientWidth === 0 || container.clientHeight === 0;
  const observer = new ResizeObserver(() => {
    const isEmpty = container.clientWidth === 0 || container.clientHeight === 0;
    const shown = wasEmpty && !isEmpty;
    wasEmpty = isEmpty;
    if (isEmpty) return;
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    if (shown) frame = requestAnimationFrame(refit);
    else timer = setTimeout(refit, SETTLE_MS);
  });
  observer.observe(container);
  return () => {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    observer.disconnect();
  };
}
