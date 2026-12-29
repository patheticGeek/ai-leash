// `@ai-leash/ui/mobile`: the phone app's screens. Each fills its window and
// takes data and callbacks, as every view here does; the rows and prompts in
// them are the desktop's own.

export { VISIBLE_DONE } from "../nav/navRows";
export type { ActionsScreenProps } from "./ActionsScreen";
export { ActionsScreen } from "./ActionsScreen";
export type {
  ComputerUpdateBlockProps,
  UpdateBannerProps,
  UpdateReminderDialogProps,
  UpdateRequiredScreenProps,
  VersionNoticeProps,
} from "./AppUpdate";
export {
  ComputerUpdateScreen,
  DevBadge,
  UpdateBanner,
  UpdateReminderDialog,
  UpdateRequiredScreen,
} from "./AppUpdate";
export type { ActionsSheet, ActionsTool } from "./actionsTool";
export { ACTIONS_SHEETS } from "./actionsTool";
export type { BoardScreenProps } from "./BoardScreen";
export { BoardScreen } from "./BoardScreen";
export type {
  BoardSheet,
  BoardView,
  NewTaskSheet,
  TaskSheet,
} from "./boardSheets";
export {
  BOARD_SHEETS,
  isOfTask,
  NEW_TASK_SHEETS,
  TASK_SHEETS,
} from "./boardSheets";
export type { ComputerAgentScreenProps } from "./ComputerAgentScreen";
export { ComputerAgentScreen } from "./ComputerAgentScreen";
export type {
  ComputerAgentsScreenProps,
  ThreadDefaults,
} from "./ComputerAgentsScreen";
export { ComputerAgentsScreen } from "./ComputerAgentsScreen";
export {
  ComputerEditorScreen,
  ComputerFilesScreen,
  ComputerThreadsScreen,
} from "./ComputerPreferenceScreens";
export type { ComputersSheetProps } from "./ComputersSheet";
export { ComputersSheet } from "./ComputersSheet";
export type { ConnectScreenProps, FoundComputer } from "./ConnectScreen";
export { ConnectScreen } from "./ConnectScreen";
export type { CheckoutPick, ProjectCheckouts } from "./checkoutPick";
export type { CommentSheet, DiffSheet } from "./commentSheets";
export { COMMENT_SHEETS, DIFF_SHEETS } from "./commentSheets";
export type { ComputerPage, ComputerPageProps } from "./computerPages";
export { COMPUTER_PAGES } from "./computerPages";
export type { MobileComputer, MobileConnection } from "./computers";
export type { DiffScreenProps, ReviewSending } from "./DiffScreen";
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
export type { MessageBoxProps, MessageUpload } from "./MessageBox";
export type {
  MobileAccess,
  MobileSettingsScreenProps,
} from "./MobileSettingsScreen";
export { MobileSettingsScreen } from "./MobileSettingsScreen";
export { isOptionPage } from "./messageSheets";
export type { NewTaskDraft, NewTaskScreenProps } from "./NewTaskScreen";
export { NewTaskScreen } from "./NewTaskScreen";
export type {
  NewThreadScreenProps,
  NewThreadWriting,
} from "./NewThreadScreen";
export { NewThreadScreen } from "./NewThreadScreen";
export type { NewThreadSheet } from "./newThreadSheets";
export { NEW_THREAD_SHEETS } from "./newThreadSheets";
export type { OutputScreenProps, OutputSubject } from "./OutputScreen";
export { OutputScreen } from "./OutputScreen";
export type { OpenThread } from "./openThread";
export type { PairingScreenProps } from "./PairingScreen";
export { PairingScreen } from "./PairingScreen";
export type { OnSheetChange } from "./PhoneSheet";
export type { ProjectActionsProps } from "./ProjectActions";
export { phoneTheme } from "./phoneTheme";
export type { ProjectActionSheet } from "./projectActionSheets";
export { PROJECT_ACTION_SHEETS } from "./projectActionSheets";
export type { ProjectOpens } from "./projectOpens";
export type { MessageReview } from "./ReviewSheet";
export type { SettingsSheet } from "./settingsSheets";
export { SETTINGS_SHEETS } from "./settingsSheets";
export type { TakeoverAccessDialogProps } from "./TakeoverAccessDialog";
export { TakeoverAccessDialog } from "./TakeoverAccessDialog";
export type { TakeoverScreenProps } from "./TakeoverScreen";
export { TakeoverScreen } from "./TakeoverScreen";
export type { TaskAgentPicks } from "./TaskAgent";
export type { TaskScreenProps } from "./TaskScreen";
export { TaskScreen } from "./TaskScreen";
export type { TerminalScreenProps } from "./TerminalScreen";
export { TerminalScreen } from "./TerminalScreen";
export type { PhoneShell, TerminalsScreenProps } from "./TerminalsScreen";
export { TerminalsScreen } from "./TerminalsScreen";
export type {
  ThreadActionsProps,
  ThreadActionsSheetsProps,
} from "./ThreadActions";
export { ThreadActionsSheets } from "./ThreadActions";
export type { DonePages } from "./ThreadLists";
export type {
  ThreadScreenProps,
  ThreadWriting,
} from "./ThreadScreen";
export { ThreadScreen } from "./ThreadScreen";
export type { ThreadSearch, ThreadsScreenProps } from "./ThreadsScreen";
export { ThreadsScreen } from "./ThreadsScreen";
export type { ThreadWorktrees } from "./ThreadWorktrees";
export type { TerminalSheet } from "./terminalSheets";
export { TERMINAL_SHEETS } from "./terminalSheets";
export type { OutputSheet, TerminalsTool } from "./terminalsTool";
export { OUTPUT_SHEETS } from "./terminalsTool";
export type { ThreadActionSheet } from "./threadActionSheets";
export { THREAD_ACTION_SHEETS } from "./threadActionSheets";
export type { ThreadsView } from "./threadRows";
export type { ThreadSheet } from "./threadSheets";
export { threadSheetNamed } from "./threadSheets";
export { useThreadDoneToast } from "./useThreadDoneToast";
