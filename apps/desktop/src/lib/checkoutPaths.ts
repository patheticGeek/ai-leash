// The host names what's in a checkout from there on, with "/" between the
// folders. Tabs, links and the external editor have whole paths, as this
// computer writes them.

const isWindows = (path: string) => /^([a-z]:|\\\\)/i.test(path);

export const isWholePath = (path: string) =>
  path.startsWith("/") || isWindows(path);

/** A whole path as the host has it in the checkout at `root`: "" for the
 * checkout itself, and still whole for one outside it. */
export function pathIn(root: string, path: string): string {
  const slashed = (p: string) =>
    isWindows(root) ? p.replaceAll("\\", "/") : p;
  const folder = slashed(root).replace(/\/$/, "");
  const whole = slashed(path);
  if (whole === folder) return "";
  return whole.startsWith(`${folder}/`) ? whole.slice(folder.length + 1) : path;
}

/** The other way around. */
export function wholePath(root: string, path: string): string {
  if (path === "") return root;
  if (isWholePath(path)) return path;
  const separator = isWindows(root) ? "\\" : "/";
  const folder = root.endsWith(separator) ? root : root + separator;
  return folder + path.replaceAll("/", separator);
}
