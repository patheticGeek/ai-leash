// `@ai-leash/ui/panels`: what the side panel and the tab strips show around a
// thread, and the small dialogs they open. Each view takes plain data and
// callbacks; the app's containers (`apps/desktop/src/features/...`) hold the
// queries, the store and Tauri.

export type { ActionsPanelProps } from "./ActionsPanel";
export { ActionsPanel } from "./ActionsPanel";
export type { ActionsSplitButtonProps } from "./ActionsSplitButton";
export { ActionsSplitButton } from "./ActionsSplitButton";
export type { BrowserPanelProps } from "./BrowserPanel";
export { BrowserPanel, BrowserUnavailable } from "./BrowserPanel";
export { CommentThread } from "./CommentThread";
export type { DebugEvent, DebugEventsPanelProps } from "./DebugEventsPanel";
export { DebugEventsPanel } from "./DebugEventsPanel";
export type { DiffReview } from "./DiffLines";
export type { DiffHunks, DiffPanelProps } from "./DiffPanel";
export { DiffPanel, NoDiffPanel } from "./DiffPanel";
export type {
  DeleteThreadDialogProps,
  RemoveProjectDialogProps,
  RenameTerminalDialogProps,
} from "./dialogs";
export {
  DeleteThreadDialog,
  RemoveProjectDialog,
  RenameTerminalDialog,
} from "./dialogs";
export type {
  FilesPanelProps,
  NameOutcome,
} from "./FilesPanel";
export { FilesPanel } from "./FilesPanel";
export type {
  FileEditorFrameProps,
  FileMedia,
  FileViewMode,
  MediaFileViewProps,
} from "./FileView";
export { BinaryFileView, FileEditorFrame, MediaFileView } from "./FileView";
export type { FileEntry, FileMatch } from "./fileRows";
export { TabSlotBox, TerminalBox } from "./HostBox";
export type { HtmlFilePanelProps } from "./HtmlFilePanel";
export { HtmlFilePanel } from "./HtmlFilePanel";
export type { HtmlPreviewPanelProps } from "./HtmlPreviewPanel";
export { HtmlPreviewPanel } from "./HtmlPreviewPanel";
export { OpenInEditorButton } from "./OpenInEditorButton";
export type { PagePicture, PageViewProps } from "./PageView";
export type { PanelRow, PanelRowsProps } from "./PanelRows";
export { PanelRows } from "./PanelRows";
export {
  PanelEmptyState,
  PanelErrorState,
  PanelSkeletonRows,
} from "./PanelStates";
export { QuotaDetails } from "./QuotaDetails";
export type { ReviewDrawerProps } from "./ReviewDrawer";
export { ReviewDrawer } from "./ReviewDrawer";
export type { RunningTreeProps } from "./RunningTree";
export { RunningTree } from "./RunningTree";
export type { SubAgentsPanelProps } from "./SubAgentsPanel";
export { SubAgentsPanel } from "./SubAgentsPanel";
export { TabDragPreview } from "./TabDragPreview";
export type {
  DrawTab,
  StripTab,
  TabDragProps,
  TabIconTone,
  TabStripProps,
} from "./TabStrip";
export { TabStrip } from "./TabStrip";
export type { TerminalColors } from "./terminalColors";
export { terminalColors } from "./terminalColors";
export {
  useConnectRequestToast,
  useOpenOutsideToast,
  useOpenSiteToast,
} from "./toasts";
export type { UsageCardsProps } from "./UsageCards";
export { UsageCards } from "./UsageCards";
