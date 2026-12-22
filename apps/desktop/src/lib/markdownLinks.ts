// Where a link in rendered Markdown goes when clicked. Kept to this one
// function so other kinds of link (thread links, say) can slot in beside the
// three it knows:
//   - external (http(s), mailto, any other scheme, or a bare `#anchor`): left
//     to the webview, which hands it to the system browser as before;
//   - a local file: opened in the side panel (`openFile`), at its lines for
//     a `#L12` / `#L12-L20` anchor;
//   - a local `.html`/`.htm` file: opened in the in-app preview tab.
// A file link outside the checkout is `outside`: never read into the app (the
// opener offers it to the OS's default app instead).

export interface LineRange {
  startLine: number;
  endLine: number;
}

export type LinkRoute =
  | { kind: "external" }
  | { kind: "file"; path: string; lines?: LineRange }
  | { kind: "preview"; path: string }
  | { kind: "outside"; path: string };

// A URL scheme (`https:`, `mailto:`, `file:`…), but not a Windows drive
// letter (`C:\…`, `C:/…`).
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const DRIVE = /^[a-z]:[\\/]/i;

/** Whether `href` points at a local file: relative (`docs/a.md`, `./a.md`,
 * `../a.md`), absolute (`/home/…/a.md`, `C:\…`), or a `file://` URL. A bare
 * `#anchor`, a protocol-relative `//host/…` and every other scheme aren't. */
export function isFileHref(href: string): boolean {
  if (!href || href.startsWith("#") || href.startsWith("?")) return false;
  if (href.startsWith("//")) return false;
  if (DRIVE.test(href)) return true;
  if (SCHEME.test(href)) return /^file:/i.test(href);
  return true;
}

/** `#L12` → lines 12–12, `#L12-L20` (or `#L12-20`) → 12–20; anything else
 * (or a backwards range's zero) → none. */
export function parseLineAnchor(hash: string): LineRange | undefined {
  const m = /^#?L(\d+)(?:-L?(\d+))?$/i.exec(hash);
  if (!m) return undefined;
  const start = Number(m[1]);
  const end = m[2] ? Number(m[2]) : start;
  if (start < 1) return undefined;
  return { startLine: Math.min(start, end), endLine: Math.max(start, end) };
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function isAbsolute(path: string): boolean {
  return path.startsWith("/") || DRIVE.test(path);
}

/** `path` with `.`/`..` segments folded and `/` separators. Absolute (from
 * `/` or a drive) when `path` is, or else joined onto `base`. A `..` above
 * the top stays at the top. */
export function resolvePath(base: string, path: string): string {
  const full = (isAbsolute(path) ? path : `${base}/${path}`).replace(
    /\\/g,
    "/",
  );
  const drive = /^[a-z]:/i.exec(full)?.[0] ?? "";
  const parts: string[] = [];
  for (const part of full.slice(drive.length).split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `${drive}/${parts.join("/")}`;
}

/** Whether `path` is `root` or under it (both already `resolvePath`ed). */
export function isInside(root: string, path: string): boolean {
  const r = root.replace(/\/+$/, "");
  return path === r || path.startsWith(`${r}/`);
}

export function isHtmlFile(path: string): boolean {
  return /\.html?$/i.test(path);
}

/** Routes a clicked Markdown link. `base` is the folder relative links
 * resolve against (a Markdown file's own folder, else the thread's checkout);
 * `root` is the checkout no file may leave. */
export function routeLink(
  href: string,
  { base, root }: { base: string; root: string },
): LinkRoute {
  if (!isFileHref(href)) return { kind: "external" };
  let rest = href;
  if (/^file:/i.test(rest)) {
    // file:///abs/path, file://localhost/abs/path; file:///C:/x on Windows.
    rest = rest.replace(/^file:(\/\/[^/]*)?/i, "");
    if (/^\/[a-z]:/i.test(rest)) rest = rest.slice(1);
  }
  const hashAt = rest.indexOf("#");
  const hash = hashAt >= 0 ? rest.slice(hashAt) : "";
  if (hashAt >= 0) rest = rest.slice(0, hashAt);
  const queryAt = rest.indexOf("?");
  if (queryAt >= 0) rest = rest.slice(0, queryAt);
  if (!rest) return { kind: "external" };
  const rootPath = resolvePath("/", root);
  const path = resolvePath(resolvePath(rootPath, base), decode(rest));
  if (!isInside(rootPath, path)) return { kind: "outside", path };
  if (isHtmlFile(path)) return { kind: "preview", path };
  const lines = parseLineAnchor(hash);
  return lines ? { kind: "file", path, lines } : { kind: "file", path };
}

/** The folder `path` is in (`/a/b.md` → `/a`). */
export function folderOf(path: string): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut > 0 ? path.slice(0, cut) : path.slice(0, cut + 1) || ".";
}
