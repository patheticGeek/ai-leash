// `@ai-leash/ui/shell`: the workspace's frame. `WorkspaceShell` takes the nav
// panel, the centre and the side panel as slots; the rest are the pieces the
// slots are filled with.

export { ExpandNavPanelButton, OpenTabButton } from "./bandButtons";
export { NoTabsState, WelcomeState } from "./CentreStates";
export { Pane } from "./Pane";
export type { NavPanelCollapse, PaneWidth } from "./panes";
export { useNavPanelCollapse } from "./panes";
export { SidePanel } from "./SidePanel";
export type { TabTool } from "./TabPicker";
export { TabPicker } from "./TabPicker";
export { TopBand } from "./TopBand";
export type { WorkspaceShellProps } from "./WorkspaceShell";
export { WorkspaceShell } from "./WorkspaceShell";
