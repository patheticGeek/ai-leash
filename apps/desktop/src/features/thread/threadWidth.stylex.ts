import * as stylex from "@stylexjs/stylex";

export const threadWidthStyles = stylex.create({
  sm: { maxWidth: 800 },
  md: { maxWidth: 912 },
  lg: { maxWidth: 1024 },
  xl: { maxWidth: 1280 },
  full: { maxWidth: "none" },
});
