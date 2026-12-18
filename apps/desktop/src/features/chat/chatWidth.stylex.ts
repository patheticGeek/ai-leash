import * as stylex from "@stylexjs/stylex";

export const chatWidthStyles = stylex.create({
  default: { maxWidth: 800 },
  lg: { maxWidth: 1024 },
  xl: { maxWidth: 1280 },
  full: { maxWidth: "none" },
});
