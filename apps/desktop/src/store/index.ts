import { create } from "zustand";
import { type DebugSlice, debugSlice } from "./debugSlice";
import { type ElicitationSlice, elicitationSlice } from "./elicitationSlice";
import { type NavPanelSlice, navPanelSlice } from "./navPanelSlice";
import { type PanelSlice, panelSlice } from "./panelSlice";
import { type PermissionSlice, permissionSlice } from "./permissionSlice";
import { type ProjectSlice, projectSlice } from "./projectSlice";
import { type ReviewSlice, reviewSlice } from "./reviewSlice";
import { type SelectionSlice, selectionSlice } from "./selectionSlice";
import { type SubAgentSlice, subAgentSlice } from "./subAgentSlice";
import { type ThreadSlice, threadSlice } from "./threadSlice";

export type AppStore = ProjectSlice &
  SelectionSlice &
  PermissionSlice &
  ElicitationSlice &
  SubAgentSlice &
  PanelSlice &
  ThreadSlice &
  DebugSlice &
  NavPanelSlice &
  ReviewSlice;

export const useAppStore = create<AppStore>()((...a) => ({
  ...projectSlice(...a),
  ...selectionSlice(...a),
  ...permissionSlice(...a),
  ...elicitationSlice(...a),
  ...subAgentSlice(...a),
  ...panelSlice(...a),
  ...threadSlice(...a),
  ...debugSlice(...a),
  ...navPanelSlice(...a),
  ...reviewSlice(...a),
}));

export type { AcpDebugEvent } from "./debugSlice";
export { debugEventLog, debugEventsSnapshot } from "./debugSlice";
export {
  elicitationForThread,
  elicitationsForThread,
} from "./elicitationSlice";
export type {
  PanelTabKind,
  PreviewSource,
  TabArea,
  TabKind,
  WorkspaceTab,
} from "./panelSlice";
export { tabTitle } from "./panelSlice";
export type { PermissionMode } from "./permissionSlice";
export {
  isPermissionMode,
  permissionForThread,
  permissionsForThread,
  planRequestFor,
  promptPermissionsForThread,
} from "./permissionSlice";
// Re-exported so every existing `from "../store"` (or `from "./store"`)
// import site keeps working unchanged — this module is the same public API
// `src/store.ts` used to export directly, just backed by slices now.
export type { RecentProject } from "./projectSlice";
export { reviewCommentsFor } from "./reviewSlice";
export type { ThreadBackendSelection } from "./selectionSlice";
export type { SubAgentJob } from "./subAgentSlice";
export type { ThreadSummary } from "./threadSlice";
