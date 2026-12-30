// `@ai-leash/ui/shell`: the workspace's frame. `WorkspaceShell` takes the nav
// panel, the centre and the side panel as slots; the rest are the pieces the
// slots are filled with, and `UiRoot`, what every app renders inside.

export {
  ExpandNavPanelButton,
  OpenTabButton,
  SidePanelToggle,
} from "./bandButtons";
export type {
  CentreBandEndProps,
  DebugIdsProps,
  WindowControlsProps,
} from "./bandControls";
export { CentreBandEnd, DebugIds, WindowControls } from "./bandControls";
export { NoTabsState, WelcomeState } from "./CentreStates";
export { Pane } from "./Pane";
export type { NavPanelCollapse, PaneWidth, SidePanelWidth } from "./panes";
export { TOP_BAR_HEIGHT, useNavPanelCollapse } from "./panes";
export { SidePanel } from "./SidePanel";
export type { OtherTerminal, TabTool } from "./TabPicker";
export { TabPicker } from "./TabPicker";
export { TopBand } from "./TopBand";
export { UiRoot } from "./UiRoot";
export type { WorkspaceShellProps } from "./WorkspaceShell";
export { WorkspaceShell } from "./WorkspaceShell";
