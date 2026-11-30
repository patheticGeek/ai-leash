import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { useRef } from "react";
import { useTrackBandFit } from "./BoardBand";
import BoardView from "./BoardView";

const styles = stylex.create({
  fill: { height: "100%", minHeight: 0 },
});

// A project's board, as its board chat's primary tab (titled Board in the
// strip — `TabStrip`). Pinned to the centre, where the top band holds its
// controls (`BoardBand`): how many of them fit follows this view's width,
// which is the band's.
export default function BoardTab({ projectRoot }: { projectRoot: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useTrackBandFit(ref, projectRoot);
  return (
    <VStack ref={ref} xstyle={styles.fill}>
      <BoardView projectRoot={projectRoot} />
    </VStack>
  );
}
