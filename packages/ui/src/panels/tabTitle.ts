// Tab titles are single-line; cap very long ones (file paths, sub-agent
// descriptions) so one tab can't take the whole strip.
const MAX_TITLE = 32;
export const clipTitle = (title: string) =>
  title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1)}…` : title;

/** Whether a title is long enough that `clipTitle` cuts it. */
export const isClippedTitle = (title: string) => title.length > MAX_TITLE;
