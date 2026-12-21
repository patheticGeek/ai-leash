/** `path` after `from` (a file or folder) was renamed or moved to `to`: `to`
 * itself, or `to` plus the rest for a path under it. `null` when `path`
 * isn't `from` or under it. */
export function rebasePath(
  path: string,
  from: string,
  to: string,
): string | null {
  if (path === from) return to;
  for (const sep of ["/", "\\"]) {
    if (path.startsWith(from + sep)) return to + path.slice(from.length);
  }
  return null;
}

/** Whether `path` is `ancestor` or under it. */
export function isSameOrUnder(path: string, ancestor: string): boolean {
  return rebasePath(path, ancestor, "") !== null;
}

/** The last segment of a path. */
export function baseName(path: string): string {
  return path.slice(
    Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1,
  );
}

/** A path's folder. */
export function parentDir(path: string): string {
  return path.slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")));
}
