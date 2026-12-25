// The pages an HTML file's browser tab has been to, for its Back and Forward.
// Kept by the app rather than left to `history`, which a frame shares with the
// app's own window. Addresses are without their origin, which changes from run
// to run, so a trail can be saved with its tab.

export interface TrailPage {
  /** Path, query and hash. */
  url: string;
  /** The file it is, from the project's folder (`/docs/index.html`). */
  path: string;
}

export interface PageTrail {
  pages: TrailPage[];
  /** The one shown. */
  at: number;
}

// Enough for anyone's Back; the trail is saved with the tab.
const MAX_PAGES = 50;

/** `trail` once `page` has loaded: the page it was already on (a reload, or
 * Back getting there), or a new one that ends what was ahead. */
export function visit(
  trail: PageTrail | undefined,
  page: TrailPage,
): PageTrail {
  if (!trail) return { pages: [page], at: 0 };
  const isSame = trail.pages[trail.at]?.url === page.url;
  const before = trail.pages.slice(0, isSame ? trail.at : trail.at + 1);
  const after = isSame ? trail.pages.slice(trail.at + 1) : [];
  const kept = before.slice(-(MAX_PAGES - 1));
  return { pages: [...kept, page, ...after], at: kept.length };
}

/** A file's path as an address. */
export function pageUrl(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}
