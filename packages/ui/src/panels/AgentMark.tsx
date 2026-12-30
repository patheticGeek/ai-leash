import { VStack } from "@astryxdesign/core/Stack";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { MousePointer2 } from "lucide-react";

const STILL = "@media (prefers-reduced-motion: reduce)";

const hit = stylex.keyframes({
  from: { opacity: 1, transform: "scale(0.3)" },
  to: { opacity: 0, transform: "scale(1.5)" },
});

const styles = stylex.create({
  mark: {
    position: "absolute",
    top: 0,
    left: 0,
    pointerEvents: "none",
    color: colorVars["--color-icon-blue"],
    transitionProperty: "transform",
    transitionDuration: { default: "450ms", [STILL]: "0s" },
    transitionTimingFunction: "ease",
  },
  at: (x: number, y: number) => ({ transform: `translate(${x}px, ${y}px)` }),
  // Around the tip of the pointer.
  ring: {
    position: "absolute",
    top: "-15px",
    left: "-15px",
    width: "30px",
    height: "30px",
    borderRadius: "50%",
    borderWidth: "2px",
    borderStyle: "solid",
    borderColor: "currentColor",
    opacity: { default: 0, [STILL]: 1 },
    animationName: { default: hit, [STILL]: "none" },
    animationDuration: "700ms",
    animationTimingFunction: "ease-out",
  },
});

/** Where an agent did the last thing, drawn over the page's picture: the site
 * never sees it. */
export function AgentMark({
  x,
  y,
  number,
}: {
  x: number;
  y: number;
  /** Another one: something was done, there or in the same place again. */
  number: number;
}) {
  return (
    <VStack aria-hidden xstyle={[styles.mark, styles.at(x, y)]}>
      <VStack key={number} xstyle={styles.ring} />
      <MousePointer2 size={22} fill="currentColor" stroke="white" />
    </VStack>
  );
}
