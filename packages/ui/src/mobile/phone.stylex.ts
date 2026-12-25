import * as stylex from "@stylexjs/stylex";

// The phone's own measures, which the theme has no token for. The rest (type,
// controls, corners) are the phone theme's (`@ai-leash/theme/phone`).
// docs/design-guide.md, "On the phone", says what each is for.
export const phoneSizes = stylex.defineConsts({
  // The least a finger can hit, both ways.
  touch: "48px",
  // A row with one line, a row with a second one, and the top bar.
  row: "56px",
  tallRow: "64px",
  // One that's only read: a fact, a section's name without a button.
  quietRow: "40px",
  icon: "24px",
  // What's drawn of a button that has the whole `touch` around it.
  round: "4px",
  chip: "6px",
  sheetCorner: "24px",
  thumbnail: "72px",
});

// The one text size between what's read (16/24) and a second line (13/18): the
// chip and the names of sections.
export const phoneText = stylex.defineConsts({
  controlSize: "0.875rem",
  controlLeading: "1.4286",
});
