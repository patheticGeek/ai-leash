import { VStack } from "@astryxdesign/core/Stack";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import type { Ref } from "react";

const styles = stylex.create({
  slot: { height: "100%", minHeight: 0 },
  hidden: { display: "none" },
  terminal: {
    height: "100%",
    minHeight: 0,
    boxSizing: "border-box",
    backgroundColor: "var(--color-syntax-background)",
    paddingBlock: spacingVars["--spacing-2"],
    paddingInline: spacingVars["--spacing-3"],
  },
  sideways: { overflowX: "auto", overflowY: "hidden" },
});

// Boxes the app puts something of its own into, which isn't React's to draw:
// it gives them a ref and fills the element.

// A tab's content: fills its area, or hidden while another tab shows (kept in
// the DOM, so its scroll position and live state survive).
export function TabSlotBox({
  ref,
  isVisible,
}: {
  ref: Ref<HTMLDivElement>;
  isVisible: boolean;
}) {
  return <VStack ref={ref} xstyle={isVisible ? styles.slot : styles.hidden} />;
}

// An xterm: fills its tab, inset like a code block's body, on the code
// background (see `terminalColors`). One that may be wider than it, with
// another device's size, scrolls sideways.
export function TerminalBox({
  ref,
  isWide,
}: {
  ref: Ref<HTMLDivElement>;
  isWide?: boolean;
}) {
  return (
    <VStack ref={ref} xstyle={[styles.terminal, isWide && styles.sideways]} />
  );
}
