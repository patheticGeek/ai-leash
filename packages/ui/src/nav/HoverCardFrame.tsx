// The hover card's surface and width for the cards' own stories: what
// `RowFrame` gives them in the nav panel.

import { Card } from "@astryxdesign/core/Card";
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { rowHoverCard } from "../primitives/rowHoverCard.stylex";

const styles = stylex.create({
  frame: { width: rowHoverCard.width, maxWidth: "100%" },
});

export function HoverCardFrame({ children }: { children: ReactNode }) {
  return <Card xstyle={styles.frame}>{children}</Card>;
}
