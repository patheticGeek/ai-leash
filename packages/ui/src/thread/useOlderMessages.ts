import { type RefObject, useEffect, useEffectEvent } from "react";

/** The messages before the first one a transcript has, for one that gets them
 * a page at a time. */
export interface OlderMessages {
  /** How many entries were put before the first ones so far: what an entry is
   * known by stays the same through it. */
  count: number;
  hasMore: boolean;
  isLoading: boolean;
  /** Why the last page didn't come. It's asked for again only by the user. */
  error: string | null;
  onLoad: () => void;
}

/** Asks for the next page while less than a screen is left above the view. */
export function useOlderMessages(
  viewportRef: RefObject<HTMLElement | null>,
  // Whether the view follows the end; it may not be there yet.
  isStuck: () => boolean,
  older: OlderMessages | undefined,
) {
  const load = useEffectEvent(() => {
    const viewport = viewportRef.current;
    if (!viewport || !older?.hasMore || older.isLoading || older.error) return;
    const { clientHeight, scrollHeight, scrollTop } = viewport;
    const above = isStuck() ? scrollHeight - clientHeight : scrollTop;
    if (above <= clientHeight) older.onLoad();
  });
  // Each page: one may not fill the screen.
  useEffect(load);
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onScroll = () => load();
    viewport.addEventListener("scroll", onScroll, { passive: true });
    return () => viewport.removeEventListener("scroll", onScroll);
  }, [viewportRef]);
}
