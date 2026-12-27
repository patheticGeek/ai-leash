import type { BrowserDevice, BrowserPageSize } from "@ai-leash/core/types";

/** Room for a page, in CSS pixels. */
export interface Box {
  width: number;
  height: number;
}

/** Chrome DevTools' limits (`EmulatedDevices.ts`: `MinDeviceSize`, `MaxDeviceSize`). */
export const MIN_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 9999;

/** Left free around a page with a size of its own, on each side. */
export const STAGE_MARGIN = 12;

const inLimits = (length: number) =>
  Math.min(MAX_PAGE_SIZE, Math.max(MIN_PAGE_SIZE, Math.round(length)));

/** The page on a device, upright and as big as fits. */
export const sizeOnDevice = (device: BrowserDevice): BrowserPageSize => ({
  device: device.name,
  width: device.width,
  height: device.height,
  scale: device.scale,
  hasTouch: device.hasTouch,
  zoom: null,
});

/** A size of the user's own, starting from the one there is: `box` and the
 * screen's pixels when the page fits its tab. */
export const customSize = (
  size: BrowserPageSize | null,
  box: Box,
): BrowserPageSize =>
  size
    ? { ...size, device: null }
    : {
        device: null,
        width: inLimits(box.width),
        height: inLimits(box.height),
        scale: window.devicePixelRatio,
        hasTouch: false,
        zoom: null,
      };

/** How big a page is drawn in `box`. To fit it's shrunk, never enlarged. */
export function zoomIn(size: BrowserPageSize | null, box: Box | null): number {
  if (!size) return 1;
  if (size.zoom !== null) return size.zoom;
  if (!box) return 1;
  const fits = (room: number, length: number) =>
    Math.max(0, room - 2 * STAGE_MARGIN) / length;
  return Math.min(
    1,
    fits(box.width, size.width),
    fits(box.height, size.height),
  );
}
