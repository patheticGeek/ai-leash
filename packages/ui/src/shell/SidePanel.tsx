import { LayoutPanel } from "@astryxdesign/core/Layout";
import { ResizeHandle } from "@astryxdesign/core/Resizable";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { type PaneWidth, usePaneWidth } from "./panes";

const styles = stylex.create({
  // On the nav panel's colour, a step up from the centre's, so the thread is
  // the darkest (most focused) surface between two panels.
  panel: { backgroundColor: colorVars["--color-background-body"] },
});

const SIDE_PANEL_WIDTH: PaneWidth = {
  defaultWidth: 360,
  minWidth: 240,
  maxWidth: 720,
};

// The side panel's frame, for `WorkspaceShell`'s `sidePanel`: the panel and
// the handle that resizes it. It owns its width, so a drag re-renders only
// this; `children` (a `Pane`) are passed in already made.
export function SidePanel({
  width = SIDE_PANEL_WIDTH,
  children,
}: {
  width?: PaneWidth;
  children: ReactNode;
}) {
  const region = usePaneWidth(width);
  return (
    <>
      <ResizeHandle
        direction="horizontal"
        hasDivider={false}
        isReversed
        isAlwaysVisible={false}
        resizable={region}
        label="Resize side panel"
      />
      <LayoutPanel
        resizable={region}
        hasDivider={false}
        padding={0}
        isScrollable={false}
        label="Side panel"
        xstyle={styles.panel}
      >
        {children}
      </LayoutPanel>
    </>
  );
}
