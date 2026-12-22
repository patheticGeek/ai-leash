import {
  type ResizableRegion,
  useResizable,
} from "@astryxdesign/core/Resizable";
import { createContext, use, useMemo } from "react";

// A top band's height in pixels (`TopBand`'s row, `--spacing-9`): where a
// floating panel stops when dragged up, so it never covers the window
// controls.
export const TOP_BAR_HEIGHT = 36;

// A resizable pane's width, in pixels. With a `storageKey` the width (and, for
// the nav panel, whether it's collapsed) is remembered across restarts, in
// localStorage: it's this screen's layout, not the user's data.
export interface PaneWidth {
  storageKey?: string;
  // The width until a remembered one is found.
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  onWidthChange?: (width: number) => void;
}

// Astryx's `useResizable` for one pane. It re-renders its owner on every
// pointer move of a drag, so call it in the component that draws that pane,
// never higher.
export function usePaneWidth(
  { storageKey, defaultWidth, minWidth, maxWidth, onWidthChange }: PaneWidth,
  {
    isCollapsible = false,
    isDefaultCollapsed = false,
  }: { isCollapsible?: boolean; isDefaultCollapsed?: boolean } = {},
) {
  return useResizable({
    defaultSize: defaultWidth,
    minSize: minWidth,
    maxSize: maxWidth,
    autoSaveId: storageKey,
    collapsible: isCollapsible,
    defaultIsCollapsed: isDefaultCollapsed,
    onSizeChange: onWidthChange,
  });
}

// One controlled collapse config shared by the nav panel and everything that
// toggles it from outside: the centre's top band, the palette, the shortcuts.
// The nav panel's resizable region owns the state, so it's saved with the
// width. Expanded, the toggle sits at the top of the panel beside the logo;
// collapsed, the panel is an icon rail and the toggle leads the centre's top
// band instead (`ExpandNavPanelButton`). `hasButton: false` turns off the
// SideNav's own toggle in its footer.
export interface NavPanelCollapse {
  isCollapsed: boolean;
  onCollapsedChange: (isCollapsed: boolean) => void;
  hasButton: false;
}

export function useCollapseOf(region: ResizableRegion): NavPanelCollapse {
  const { isCollapsed, collapse, expand } = region;
  return useMemo(
    () => ({
      isCollapsed,
      onCollapsedChange: (next: boolean) => (next ? collapse() : expand()),
      hasButton: false as const,
    }),
    [isCollapsed, collapse, expand],
  );
}

// Two contexts, both from `WorkspaceShell`: the region changes on every
// pointer move of a drag and only the nav panel's frame reads it; the
// collapse config changes only on collapse or expand.
export const NavPanelRegionContext = createContext<ResizableRegion | null>(
  null,
);
export const NavPanelCollapseContext = createContext<NavPanelCollapse | null>(
  null,
);

// The nav panel's collapse config, anywhere under a `WorkspaceShell`.
export function useNavPanelCollapse(): NavPanelCollapse {
  const value = use(NavPanelCollapseContext);
  if (!value) throw new Error("useNavPanelCollapse: no WorkspaceShell above");
  return value;
}
