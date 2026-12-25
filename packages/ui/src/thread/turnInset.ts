import { sizeVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";

// One left edge for an agent turn. A ghost bubble keeps the filled bubble's
// inline padding (--spacing-4 at the transcript's balanced and compact
// densities), so a reply's text starts that far in from the message edge.
// Everything else in the turn — its `ThreadToolCalls` rows (activity groups,
// the Worked-for row) and its metadata lines (time/copy, Working for) — is
// inset by the same step so its icon and label start at the reply text.
// The phone's theme, which takes that padding off the bubble, takes this one off
// too (`--turn-inset`).
// `fullWidth`: a `ThreadToolCalls` row sizes to its content in the message
// column (which aligns its children to the start); stretched, every tool
// row and Worked-for row spans the column, so its hover fill and expanded
// detail are one width down the transcript.
// `row`: no margin of its own. `ChatToolCalls` puts one above itself and none
// below, so a row would sit closer to the text under it than to the text over
// it; the turn's gap (`ThreadTranscript`) is the only space between its parts.
export const turnInset = stylex.create({
  inset: {
    paddingInline: `var(--turn-inset, ${spacingVars["--spacing-4"]})`,
  },
  fullWidth: { alignSelf: "stretch", minWidth: 0 },
  row: { marginBlockStart: 0 },
  // `line`: the height of every one-line row that isn't a `ChatToolCalls` one
  // (messages between threads, follow events, notices, "Working for"), which
  // is what those rows are: down the transcript, lines keep one rhythm.
  line: { minHeight: spacingVars["--spacing-6"] },
});

// The icon column of a transcript line, matched to a `ThreadToolCalls` row's
// status icon: an `xsm` glyph centred in a --spacing-4 (16px) box, then a
// --spacing-1-5 gap to the label. `box` is that box for a plain icon;
// `button` puts an `sm` IconButton's glyph (an `xsm` Icon) on the same
// column by pulling the button's wider box in on both sides, so the glyph,
// not the button, lines up with the tool rows' icons, and above and below,
// so it doesn't make its line taller than theirs (`turnInset.line`).
export const rowIcon = stylex.create({
  box: {
    width: spacingVars["--spacing-4"],
    height: spacingVars["--spacing-4"],
    flexShrink: 0,
  },
  button: {
    flexShrink: 0,
    marginInline: `calc((${spacingVars["--spacing-4"]} - ${sizeVars["--size-element-sm"]}) / 2)`,
    marginBlock: `calc((${spacingVars["--spacing-6"]} - ${sizeVars["--size-element-sm"]}) / 2)`,
  },
  // Any other `sm` button as a line, or in a tool row (which has padding of its
  // own): no taller than the line, either.
  inLine: {
    marginBlock: `calc((${spacingVars["--spacing-6"]} - ${sizeVars["--size-element-sm"]}) / 2)`,
  },
  inToolRow: {
    marginBlock: `calc((${spacingVars["--spacing-5"]} - ${sizeVars["--size-element-sm"]}) / 2)`,
  },
});
