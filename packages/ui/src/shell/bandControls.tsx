// The controls at the end of a top band: the centre's, and the window's own.

import { Divider } from "@astryxdesign/core/Divider";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Text } from "@astryxdesign/core/Text";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { Bug, Copy, Minus, Square, X } from "lucide-react";
import type { ReactNode } from "react";

const styles = stylex.create({
  // The divider between control groups, copied from the kanban-board
  // template's toolbar.
  toolbarDivider: {
    height: "auto",
    marginBlock: spacingVars["--spacing-1"],
    alignSelf: "stretch",
  },
});

export interface WindowControlsProps {
  isMaximized: boolean;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
}

// Minimize / maximize / close, for an app with no native title bar. They end
// whichever band is rightmost: the side panel's, or the centre's when the
// side panel isn't showing.
export function WindowControls({
  isMaximized,
  onMinimize,
  onToggleMaximize,
  onClose,
}: WindowControlsProps) {
  return (
    <>
      <Divider
        variant="strong"
        orientation="vertical"
        xstyle={styles.toolbarDivider}
      />
      <IconButton
        variant="ghost"
        size="sm"
        label="Minimize"
        icon={<Icon icon={Minus} size="sm" />}
        onClick={onMinimize}
      />
      <IconButton
        variant="ghost"
        size="sm"
        label={isMaximized ? "Restore" : "Maximize"}
        icon={<Icon icon={isMaximized ? Copy : Square} size="sm" />}
        onClick={onToggleMaximize}
      />
      <IconButton
        variant="ghost"
        size="sm"
        label="Close window"
        icon={<Icon icon={X} size="sm" />}
        onClick={onClose}
      />
    </>
  );
}

export interface DebugIdsProps {
  projectRoot: string | null;
  projectId: string | null;
  threadId: string | null;
  // The ACP session behind the thread, once one is known.
  sessionId: string | null;
}

// The project id / thread id / ACP session id line debug mode shows at the
// start of the centre band's end controls.
export function DebugIds({
  projectRoot,
  projectId,
  threadId,
  sessionId,
}: DebugIdsProps) {
  return (
    // The project root is the tooltip rather than the line itself:
    // `projectId` is the project's real identity (it survives the folder
    // being moved or renamed), but the path is what makes it recognizable
    // at a glance.
    <Tooltip
      hasHoverIndication={false}
      content={
        <VStack>
          <Text>project id / thread id / session id</Text>
          <Text>{projectRoot ?? "no project"}</Text>
        </VStack>
      }
    >
      <Text type="code" size="2xs" color="disabled" maxLines={1}>
        {projectId ?? "—"} / {threadId ?? "—"} / {sessionId ?? "—"}
      </Text>
    </Tooltip>
  );
}

export interface CentreBandEndProps {
  // Debug mode's `DebugIds` line.
  debugIds?: ReactNode;
  // The app's own buttons: Actions, Open in external editor.
  children?: ReactNode;
  // The ACP Events toggle; left out, it isn't there.
  acpEvents?: { isOpen: boolean; onToggle: () => void };
  // `shortcut` is the key as text ("⌃J").
  sidePanel: { isOpen: boolean; shortcut?: string; onToggle: () => void };
  // Shown while the side panel is closed, so its band isn't there to hold
  // them.
  windowControls?: ReactNode;
}

// The end of the centre's band: debug mode's id line, the app's buttons, the
// ACP Events toggle, the side-panel toggle and the window controls. The
// command palette opens from the nav panel's Search row, not here.
export function CentreBandEnd({
  debugIds,
  children,
  acpEvents,
  sidePanel,
  windowControls,
}: CentreBandEndProps) {
  const debugLabel = acpEvents?.isOpen ? "Close ACP Events" : "Open ACP Events";
  const action = sidePanel.isOpen ? "Close side panel" : "Open side panel";
  const sidePanelLabel = sidePanel.shortcut
    ? `${action} (${sidePanel.shortcut})`
    : action;
  return (
    <>
      {debugIds}
      {children}
      {acpEvents && (
        <IconButton
          variant="ghost"
          size="sm"
          label={debugLabel}
          tooltip={debugLabel}
          icon={<Icon icon={Bug} size="sm" color="warning" />}
          onClick={acpEvents.onToggle}
        />
      )}
      <IconButton
        variant="ghost"
        size="sm"
        label={sidePanelLabel}
        tooltip={sidePanelLabel}
        // The nav panel's collapse chevron (SideNavCollapseButton's
        // registry `chevronLeft`), mirrored for the other edge: it points
        // at the edge the panel folds into while open, and back out once
        // it's closed.
        icon={
          <Icon
            icon={sidePanel.isOpen ? "chevronRight" : "chevronLeft"}
            size="sm"
          />
        }
        onClick={sidePanel.onToggle}
      />
      {!sidePanel.isOpen && windowControls}
    </>
  );
}
