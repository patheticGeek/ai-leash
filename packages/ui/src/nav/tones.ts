// The nav panel's text tones (docs/design-guide.md, "Nav panel rows"). The
// theme has only primary, secondary and disabled text colours: primary
// (near-white) glares on a thread title at rest, and there's no tone behind
// secondary for metadata. Both are mixed from primary and disabled, never
// from secondary, since the rows below re-point `--color-text-secondary` at
// them (see `titleTone`).

import {
  colorVars,
  textSizeVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import * as stylex from "@stylexjs/stylex";

// A thread title at rest: clearly above secondary, short of primary, which
// stays for the hovered and selected row.
const TITLE_TEXT = `color-mix(in oklab, ${colorVars["--color-text-primary"]} 78%, ${colorVars["--color-text-disabled"]})`;
// Metadata and done threads: behind secondary, still readable.
const MUTED_TEXT = `color-mix(in oklab, ${colorVars["--color-text-primary"]} 32%, ${colorVars["--color-text-disabled"]})`;

export const toneStyles = stylex.create({
  // An open thread's or task's title (`TITLE_TEXT`) is a step brighter than
  // everything around it (project names, Board, the menu rows, section
  // titles: the theme's secondary side-nav-item tone); metadata and done
  // threads sit behind (`MUTED_TEXT`). The theme can't do this: it has one
  // `side-nav-item` part for every row and can't target nested rows. And
  // `xstyle` lands on SideNavItem's outer wrapper while the theme colours the
  // row's button inside it, so a `color` here never reaches the text. Instead
  // these re-point the token the theme reads for the at-rest colour, which
  // the button inherits (`titleTone`); hovered and selected rows still turn
  // primary through the theme.
  threadTitle: { "--color-text-secondary": TITLE_TEXT },
  doneTitle: { "--color-text-secondary": MUTED_TEXT },
  // Metadata: reply ages, counts, the flat rows' project · branch line.
  muted: { color: MUTED_TEXT },
  // A flat-layout thread row's label (an `Item`, not a `SideNavItem`): the
  // interface size (14px, like the rows), the grouped rows' title tone,
  // primary when hovered or selected.
  rowLabel: {
    fontSize: textSizeVars["--font-size-base"],
    color: {
      default: TITLE_TEXT,
      [stylex.when.ancestor(":hover")]: colorVars["--color-text-primary"],
    },
  },
  rowLabelOn: { color: colorVars["--color-text-primary"] },
  // "More projects" / "Show all" / "Show less": the muted third tone,
  // primary on hover, one type-scale step (12px) below the rows so they
  // don't read as another project or thread. The theme can't single out
  // buttons in the side nav (`editor how "muted ghost buttons in the side
  // nav"`), so they set it here.
  showMore: {
    alignSelf: "flex-start",
    color: {
      default: MUTED_TEXT,
      ":hover": colorVars["--color-text-primary"],
    },
    fontSize: textSizeVars["--font-size-sm"],
  },
  // Update available: green text at rest and on hover. The theme colours
  // the row's inner button `--color-text-secondary`, and primary on hover,
  // so re-point both on the wrapper.
  update: {
    "--color-text-secondary": colorVars["--color-text-green"],
    "--color-text-primary": colorVars["--color-text-green"],
  },
});

// `xstyle`'s type lists CSS properties only, not custom properties, though
// StyleX compiles them and Astryx passes `xstyle` straight to
// `stylex.props`; hence the casts.
export function titleTone(isDone: boolean): StyleXStyles {
  return (
    isDone ? toneStyles.doneTitle : toneStyles.threadTitle
  ) as StyleXStyles;
}

export const updateTone = toneStyles.update as StyleXStyles;
