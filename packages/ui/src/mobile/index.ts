// `@ai-leash/ui/mobile`: the phone app's screens. Each fills its window and
// takes data and callbacks, as every view here does; the rows and prompts in
// them are the desktop's own.

export { VISIBLE_DONE } from "../nav/navRows";
export type {
  UpdateBannerProps,
  UpdateReminderDialogProps,
  UpdateRequiredScreenProps,
} from "./AppUpdate";
export {
  DevBadge,
  UpdateBanner,
  UpdateReminderDialog,
  UpdateRequiredScreen,
} from "./AppUpdate";
export type { BoardScreenProps } from "./BoardScreen";
export { BoardScreen } from "./BoardScreen";
export type { BoardSheet, BoardView, TaskSheet } from "./boardSheets";
export { BOARD_SHEETS, TASK_SHEETS } from "./boardSheets";
export type { ComputersSheetProps } from "./ComputersSheet";
export { ComputersSheet } from "./ComputersSheet";
export type { ConnectScreenProps, FoundComputer } from "./ConnectScreen";
export { ConnectScreen } from "./ConnectScreen";
export type { CheckoutPick } from "./checkoutPick";
export type { MobileComputer, MobileConnection } from "./computers";
export type { DiffScreenProps, OpenedFile, ReviewSending } from "./DiffScreen";
export { DiffScreen } from "./DiffScreen";
export type { DiffTool } from "./diffTool";
export type { FileContent, FileScreenProps } from "./FileScreen";
export { FileScreen } from "./FileScreen";
export type { FilesScreenProps } from "./FilesScreen";
export { FilesScreen } from "./FilesScreen";
export type { FilesTool } from "./filesTool";
export type { GitScreenProps } from "./GitScreen";
export { GitScreen } from "./GitScreen";
export type { GitSheet, GitTool } from "./gitTool";
export { GIT_SHEETS } from "./gitTool";
export type {
  MessageBoxProps,
  MessageReview,
  MessageUpload,
} from "./MessageBox";
export type {
  MobileAccess,
  MobileSettingsScreenProps,
} from "./MobileSettingsScreen";
export { MobileSettingsScreen } from "./MobileSettingsScreen";
export type { NewTaskDraft, NewTaskScreenProps } from "./NewTaskScreen";
export { NewTaskScreen } from "./NewTaskScreen";
export type {
  NewThreadScreenProps,
  NewThreadSheet,
  NewThreadWriting,
} from "./NewThreadScreen";
export { NewThreadScreen } from "./NewThreadScreen";
export type { OpenThread } from "./openThread";
export { isRunning } from "./openThread";
export type { PairingScreenProps } from "./PairingScreen";
export { PairingScreen } from "./PairingScreen";
export type { TakeoverAccessDialogProps } from "./TakeoverAccessDialog";
export { TakeoverAccessDialog } from "./TakeoverAccessDialog";
export type { TakeoverScreenProps } from "./TakeoverScreen";
export { TakeoverScreen } from "./TakeoverScreen";
export type { TaskAgentPicks, TaskAgentSheet } from "./TaskAgent";
export type { TaskScreenProps } from "./TaskScreen";
export { TaskScreen } from "./TaskScreen";
export type {
  ThreadActionsProps,
  ThreadActionsSheetsProps,
} from "./ThreadActions";
export { ThreadActionsSheets } from "./ThreadActions";
export type { DonePages } from "./ThreadLists";
export type {
  ThreadScreenProps,
  ThreadSheet,
  ThreadWriting,
} from "./ThreadScreen";
export { ThreadScreen } from "./ThreadScreen";
export type { ThreadSearch, ThreadsScreenProps } from "./ThreadsScreen";
export { ThreadsScreen } from "./ThreadsScreen";
export type { ThreadActionSheet } from "./threadActionSheets";
export { THREAD_ACTION_SHEETS } from "./threadActionSheets";
export type { ThreadsView } from "./threadRows";
export { useThreadDoneToast } from "./useThreadDoneToast";
