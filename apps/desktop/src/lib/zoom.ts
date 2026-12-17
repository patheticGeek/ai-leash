// Zoom for the side panel's image and PDF viewers (`ui/ImageView`,
// `ui/PdfView`): "fit" follows the pane, a number is a fixed scale (1 is
// the file's own size). The buttons and keys step through `ZOOM_STEPS`;
// Ctrl+scroll and pinch zoom smoothly, within the same bounds.

export type Zoom = "fit" | number;

export const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8];
export const MIN_ZOOM = ZOOM_STEPS[0];
export const MAX_ZOOM = ZOOM_STEPS[ZOOM_STEPS.length - 1];

export function clampZoom(scale: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
}

/** The next step in or out from `scale` (which needn't be a step). */
export function stepZoom(scale: number, direction: 1 | -1): number {
  const next =
    direction > 0
      ? ZOOM_STEPS.find((s) => s > scale + 1e-6)
      : [...ZOOM_STEPS].reverse().find((s) => s < scale - 1e-6);
  return next ?? (direction > 0 ? MAX_ZOOM : MIN_ZOOM);
}

/** A wheel's zoom factor: smooth for a trackpad's small deltas, a step's
 * worth for a mouse notch. */
export function wheelZoomFactor(deltaY: number): number {
  return Math.exp(-Math.max(-50, Math.min(50, deltaY)) * 0.01);
}

/** The scale that fits `content` inside `box` — never above 1, so a small
 * image isn't blown up. */
export function fitScale(
  content: { width: number; height: number },
  box: { width: number; height: number },
): number {
  if (content.width <= 0 || content.height <= 0) return 1;
  if (box.width <= 0 || box.height <= 0) return 1;
  return Math.min(1, box.width / content.width, box.height / content.height);
}

/** The key a viewer's own keydown handler zooms by, or null. */
export function zoomForKey(key: string, scale: number): Zoom | null {
  switch (key) {
    case "+":
    case "=":
      return stepZoom(scale, 1);
    case "-":
      return stepZoom(scale, -1);
    case "0":
      return "fit";
    case "1":
      return 1;
    default:
      return null;
  }
}
