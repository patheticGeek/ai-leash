import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import type { ReactNode, Ref } from "react";

const styles = stylex.create({
  fill: { height: "100%" },
  // Takes what the band leaves; the positioning context for tab content that
  // overlays it.
  body: { position: "relative", flex: 1, minHeight: 0 },
});

// The centre's or the side panel's content: a top band (`TopBand`, or a tab
// strip in one), then the body, which fills the rest. `ref` is the whole
// pane, for a drop target.
export function Pane({
  band,
  children,
  ref,
}: {
  band: ReactNode;
  children: ReactNode;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <VStack ref={ref} xstyle={styles.fill}>
      {band}
      <VStack xstyle={styles.body}>{children}</VStack>
    </VStack>
  );
}
