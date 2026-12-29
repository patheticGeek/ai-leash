import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";

export const hoverCardStyles = stylex.create({
  // A long title, path or branch breaks anywhere rather than overflowing.
  text: { overflowWrap: "anywhere" },
  // Wide enough for the longest label ("Project thread"), and the same in
  // every list, so all of a card's values share one edge.
  factLabel: { width: "5.5rem", flexShrink: 0 },
  factValue: { minWidth: 0 },
  // The link is an inline box, which would sit a pixel below the ID.
  taskTitle: { display: "flex" },
  taskLink: { minWidth: 0 },
  // An icon and the smaller spinner take the same room, so the texts after
  // them line up.
  statusIcon: { width: spacingVars["--spacing-4"], flexShrink: 0 },
});
