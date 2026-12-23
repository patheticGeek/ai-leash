// The workspace's frame, the shell-side-nav template without its pinned
// header: the nav panel runs the full window height, and so do the centre and
// the side panel (the ide template's split: the centre fills, the side panel
// sits in the end slot behind a ResizeHandle that owns the divider). Each of
// the two opens with its own top band (`TopBand`), and the bands line up as
// one bar.
//
// It takes the three panes as slots and holds only the nav panel's width and
// collapse state, which everything under it reads through
// `useNavPanelCollapse`. A drag of either pane's edge re-renders only the
// component that draws that pane: pass the slots as elements made above.

import { AppShell } from "@astryxdesign/core/AppShell";
import { Layout, LayoutContent } from "@astryxdesign/core/Layout";
import { borderVars, colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useMemo, useState } from "react";
import {
  NavPanelCollapseContext,
  NavPanelRegionContext,
  PanesContainerContext,
  type PaneWidth,
  useCollapseOf,
  usePaneWidth,
} from "./panes";

const styles = stylex.create({
  // Dev/preview builds get a thin warning-coloured frame round the whole
  // window, so they can't be mistaken for the release app.
  buildFrame: {
    "::after": {
      content: '""',
      position: "fixed",
      inset: 0,
      zIndex: 999,
      pointerEvents: "none",
      borderWidth: borderVars["--border-width"],
      borderStyle: "solid",
      borderColor: colorVars["--color-border-warning"],
    },
  },
});

const NAV_PANEL_WIDTH: PaneWidth = {
  defaultWidth: 260,
  minWidth: 180,
  maxWidth: 420,
};

export interface WorkspaceShellProps {
  // A `NavPanel`, or the app's container that renders one. Left out where only
  // one pane fits (the web demo on a phone).
  navPanel?: ReactNode;
  // A `Pane`: the thread or board, under its top band.
  centre: ReactNode;
  // A `SidePanel`; nothing while it's closed, and the centre takes its width.
  sidePanel?: ReactNode;
  // A strip across the top of the window, above all three (the web demo's
  // scene switcher).
  banner?: ReactNode;
  navPanelWidth?: PaneWidth;
  // Starts as the icon rail (a remembered state wins).
  isNavPanelDefaultCollapsed?: boolean;
  // Frames the window in the warning colour (dev and preview builds).
  hasBuildFrame?: boolean;
  // What needs `useNavPanelCollapse` but isn't in a pane: the command
  // palette, the global shortcuts.
  children?: ReactNode;
}

export function WorkspaceShell({
  navPanel,
  centre,
  sidePanel,
  banner,
  navPanelWidth = NAV_PANEL_WIDTH,
  isNavPanelDefaultCollapsed = false,
  hasBuildFrame = false,
  children,
}: WorkspaceShellProps) {
  const region = usePaneWidth(navPanelWidth, {
    isCollapsible: true,
    isDefaultCollapsed: isNavPanelDefaultCollapsed,
  });
  const collapse = useCollapseOf(region);
  // In state, not a plain ref: the side panel's effects run before a ref on
  // an element above it is set, so it has to render again once there is one.
  const [panes, setPanes] = useState<HTMLElement | null>(null);
  const panesRef = useMemo(() => ({ current: panes }), [panes]);
  return (
    <NavPanelCollapseContext value={collapse}>
      <NavPanelRegionContext value={region}>
        {/* The default `elevated` variant: the nav panel sits on the body
            colour and the main region on the surface colour. The theme makes
            surface the darkest (#0f0f10) and body a step up (#161617), so
            the centre is darker than the panels either side of it. */}
        <AppShell
          contentPadding={0}
          // A desktop window, not a responsive page: the nav panel stays
          // inline however narrow the window gets, never a mobile drawer.
          mobileNav={{ breakpoint: "none", hasToggle: false }}
          xstyle={hasBuildFrame ? styles.buildFrame : undefined}
          sideNav={navPanel || undefined}
          banner={banner}
        >
          <PanesContainerContext value={panesRef}>
            <Layout
              ref={setPanes}
              height="fill"
              content={
                <LayoutContent padding={0} isScrollable={false}>
                  {centre}
                </LayoutContent>
              }
              end={sidePanel}
            />
          </PanesContainerContext>
        </AppShell>
      </NavPanelRegionContext>
      {children}
    </NavPanelCollapseContext>
  );
}
