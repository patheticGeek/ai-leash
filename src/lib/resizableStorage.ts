const RESIZABLE_STORAGE_PREFIX = "astryx-resizable:";

function isInRange(value: number, min: number, max: number): boolean {
  return Number.isFinite(value) && value >= min && value <= max;
}

export function readPersistedResizableWidth(
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const persisted = localStorage.getItem(`${RESIZABLE_STORAGE_PREFIX}${key}`);
  if (persisted != null) {
    try {
      const parsed: unknown = JSON.parse(persisted);
      const width =
        typeof parsed === "number"
          ? parsed
          : parsed && typeof parsed === "object" && "size" in parsed
            ? parsed.size
            : null;
      if (typeof width === "number" && isInRange(width, min, max)) {
        return width;
      }
    } catch {
      // Fall through to the legacy bare-number key.
    }
  }

  const legacy = Number(localStorage.getItem(key));
  return isInRange(legacy, min, max) ? legacy : fallback;
}

export function persistResizableWidth(key: string, width: number): void {
  localStorage.setItem(
    `${RESIZABLE_STORAGE_PREFIX}${key}`,
    JSON.stringify({ size: width, isCollapsed: false }),
  );
}

export function removePersistedResizableWidth(key: string): void {
  localStorage.removeItem(`${RESIZABLE_STORAGE_PREFIX}${key}`);
}
