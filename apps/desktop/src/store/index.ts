import { create } from "zustand";
import { type ConversationSlice, conversationSlice } from "./conversationSlice";
import { type DebugSlice, debugSlice } from "./debugSlice";
import { type ElicitationSlice, elicitationSlice } from "./elicitationSlice";
import { type PanelSlice, panelSlice } from "./panelSlice";
import { type PermissionSlice, permissionSlice } from "./permissionSlice";
import { type ProjectSlice, projectSlice } from "./projectSlice";
import { type ReviewSlice, reviewSlice } from "./reviewSlice";
import { type SelectionSlice, selectionSlice } from "./selectionSlice";
import { type SidebarSlice, sidebarSlice } from "./sidebarSlice";
import { type SubAgentSlice, subAgentSlice } from "./subAgentSlice";

export type AppStore = ProjectSlice &
  SelectionSlice &
  PermissionSlice &
  ElicitationSlice &
  SubAgentSlice &
  PanelSlice &
  ConversationSlice &
  DebugSlice &
  SidebarSlice &
  ReviewSlice;

export const useAppStore = create<AppStore>()((...a) => ({
  ...projectSlice(...a),
  ...selectionSlice(...a),
  ...permissionSlice(...a),
  ...elicitationSlice(...a),
  ...subAgentSlice(...a),
  ...panelSlice(...a),
  ...conversationSlice(...a),
  ...debugSlice(...a),
  ...sidebarSlice(...a),
  ...reviewSlice(...a),
}));

export type { ConversationSummary } from "./conversationSlice";
export type { AcpDebugEvent } from "./debugSlice";
export { debugEventLog, debugEventsSnapshot } from "./debugSlice";
export {
  elicitationForSession,
  elicitationsForSession,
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
  permissionForSession,
  permissionsForSession,
  planRequestFor,
  promptPermissionsForSession,
} from "./permissionSlice";
// Re-exported so every existing `from "../store"` (or `from "./store"`)
// import site keeps working unchanged — this module is the same public API
// `src/store.ts` used to export directly, just backed by slices now.
export type { RecentProject } from "./projectSlice";
export { reviewCommentsFor } from "./reviewSlice";
export type { ConversationBackendSelection } from "./selectionSlice";
export type { SubAgentTask } from "./subAgentSlice";
