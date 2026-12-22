import * as stylex from "@stylexjs/stylex";

// The centred column of a transcript and the composer under it, per width
// preference (`Preferences["transcriptWidth"]`); `full` is a narrow panel's.
export const transcriptWidthStyles = stylex.create({
  sm: { maxWidth: 800 },
  md: { maxWidth: 912 },
  lg: { maxWidth: 1024 },
  xl: { maxWidth: 1280 },
  full: { maxWidth: "none" },
});
