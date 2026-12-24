// The shell's own controls in the top bands.

import type { ThreadAttentionKind } from "@ai-leash/core/workspace";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { SideNavCollapseButton } from "@astryxdesign/core/SideNav";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { Plus } from "lucide-react";
import { ATTENTION_LOOK } from "../nav/attentionLook";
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

// Ends the centre's band: folds the side panel away or brings it back. The
// chevron is the nav panel's, mirrored: it points at the edge the panel folds
// into while open. `shortcut` is the key as text ("⌃J"). `attention`: a thread in
// the closed panel waits for the user, so the button is amber and says so.
export function SidePanelToggle({
  isOpen,
  onOpenChange,
  shortcut,
  attention = null,
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  shortcut?: string;
  attention?: ThreadAttentionKind | null;
}) {
  const action = isOpen ? "Close side panel" : "Open side panel";
  const withShortcut = shortcut ? `${action} (${shortcut})` : action;
  // Open, the panel's own tab strip marks the thread.
  const waiting = isOpen || !attention ? null : ATTENTION_LOOK[attention];
  const label = waiting ? `${withShortcut}: ${waiting.label}` : withShortcut;
  return (
    <IconButton
      variant="ghost"
      size="sm"
      label={label}
      tooltip={label}
      icon={
        <Icon
          icon={isOpen ? "chevronRight" : (waiting?.icon ?? "chevronLeft")}
          size="sm"
          color={waiting ? "warning" : undefined}
        />
      }
      onClick={() => onOpenChange(!isOpen)}
    />
  );
}
