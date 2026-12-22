import * as stylex from "@stylexjs/stylex";

export const hoverCardStyles = stylex.create({
  // A long title, path or branch wraps anywhere rather than overflowing.
  text: { overflowWrap: "anywhere" },
});
