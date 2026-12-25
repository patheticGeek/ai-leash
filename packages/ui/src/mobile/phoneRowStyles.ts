import { focusVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { phoneSizes } from "./phone.stylex";

/** What makes an Astryx `Item` a phone's row, for a list with rows of its own.
 * The whole row is what a finger hits, from edge to edge. */
export const phoneRow = stylex.create({
  base: {
    minHeight: phoneSizes.row,
    gap: spacingVars["--spacing-4"],
    paddingInline: spacingVars["--spacing-4"],
    paddingBlock: spacingVars["--spacing-1"],
    borderRadius: 0,
    // It's against the screen's edge.
    outlineOffset: `calc(-1 * ${focusVars["--focus-outline-width"]})`,
    // Else a long press selects the text and opens the browser's own menu.
    userSelect: "none",
    WebkitTouchCallout: "none",
  },
  tall: {
    minHeight: phoneSizes.tallRow,
    paddingBlock: spacingVars["--spacing-2"],
  },
  // A button at its end, which brings its own room.
  hasEndButton: { paddingInlineEnd: spacingVars["--spacing-1"] },
});
