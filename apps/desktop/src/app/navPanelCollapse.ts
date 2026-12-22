import type { ResizableRegion } from "@astryxdesign/core/Resizable";
import { createContext, use, useMemo } from "react";

// One controlled collapse config shared by the nav panel and the centre's top
// band (`SideNavCollapseButton`'s docs: a button outside the SideNav gets the
// same controlled config). The nav panel's resizable region owns the state, so
// it is saved with the width. Expanded, the toggle sits at the top of the
// rail beside the logo; collapsed, the rail is an icon strip and the toggle
// leads the centre's top band instead (`CentreBandStart`). `hasButton: false`
// turns off the SideNav's own toggle in its footer.
export interface NavPanelCollapse {
  isCollapsed: boolean;
  onCollapsedChange: (isCollapsed: boolean) => void;
  hasButton: false;
}

export function useNavPanelCollapse(region: ResizableRegion): NavPanelCollapse {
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

// The nav panel's collapse config for everything outside the nav panel (the
// centre's band, the palette, the shortcuts). Provided by `NavPanelShell`,
// which owns the nav panel's resizable region: only it re-renders while the
// nav panel is dragged, and this value changes only on collapse or expand.
export const NavPanelCollapseContext = createContext<NavPanelCollapse | null>(
  null,
);

export function useNavPanelCollapseContext(): NavPanelCollapse {
  const value = use(NavPanelCollapseContext);
  if (!value) throw new Error("outside NavPanelShell");
  return value;
}
