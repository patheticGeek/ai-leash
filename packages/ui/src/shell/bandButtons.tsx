// The shell's own controls in the top bands.

import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { SideNavCollapseButton } from "@astryxdesign/core/SideNav";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { Plus } from "lucide-react";
import { useNavPanelCollapse } from "./panes";

// Leads the centre's band, before its tabs, while the nav panel is the icon
// rail; nothing otherwise. `shortcut` is the key as text ("⌃B").
export function ExpandNavPanelButton({ shortcut }: { shortcut?: string }) {
  const collapse = useNavPanelCollapse();
  if (!collapse.isCollapsed) return null;
  return (
    <Tooltip
      content={shortcut ? `Expand nav panel (${shortcut})` : "Expand nav panel"}
      hasHoverIndication={false}
    >
      <SideNavCollapseButton
        collapsible={collapse}
        size="sm"
        label="Expand nav panel"
      />
    </Tooltip>
  );
}

// The side panel's +, which shows its tab chooser (`TabPicker`).
export function OpenTabButton({ onClick }: { onClick: () => void }) {
  return (
    <IconButton
      variant="ghost"
      size="sm"
      label="Open tab"
      tooltip="Open tab"
      icon={<Icon icon={Plus} size="sm" />}
      onClick={onClick}
    />
  );
}
