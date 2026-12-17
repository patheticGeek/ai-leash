import type { ResizableRegion } from "@astryxdesign/core/Resizable";
import { createContext, use, useMemo } from "react";

// One controlled collapse config shared by the sidebar and the centre's top
// band (`SideNavCollapseButton`'s docs: a button outside the SideNav gets the
// same controlled config). The sidebar's resizable region owns the state, so
// it is saved with the width. Expanded, the toggle sits at the top of the
// rail beside the logo; collapsed, the rail is an icon strip and the toggle
// leads the centre's top band instead (`CentreBandStart`). `hasButton: false`
// turns off the SideNav's own toggle in its footer.
export interface SidebarCollapse {
  isCollapsed: boolean;
  onCollapsedChange: (isCollapsed: boolean) => void;
  hasButton: false;
}

export function useSidebarCollapse(region: ResizableRegion): SidebarCollapse {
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

// The sidebar's collapse config for everything outside the sidebar (the
// centre's band, the palette, the shortcuts). Provided by `SidebarShell`,
// which owns the sidebar's resizable region: only it re-renders while the
// sidebar is dragged, and this value changes only on collapse or expand.
export const SidebarCollapseContext = createContext<SidebarCollapse | null>(
  null,
);

export function useSidebarCollapseContext(): SidebarCollapse {
  const value = use(SidebarCollapseContext);
  if (!value) throw new Error("outside SidebarShell");
  return value;
}
