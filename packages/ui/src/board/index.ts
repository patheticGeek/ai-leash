// `@ai-leash/ui/board`: a project's board. `BoardView` is the whole of it
// (toolbar, columns, swimlanes, drag and keyboard), and the dialogs are what
// it opens: the task window (new, details), starting and finishing a task,
// the board's settings and its epics. The smaller pieces are for the other
// places that show a task (the nav panel).

export type { TaskMove } from "@ai-leash/core/board";
export type {
  AgentChoice,
  AgentModelText,
  StartAgentFieldsProps,
  TaskAgentFieldsProps,
  TaskThreadAgent,
} from "./AgentFields";
export { StartAgentFields, TaskAgentFields } from "./AgentFields";
export type { BoardSettingsDialogProps } from "./BoardSettingsDialog";
export { default as BoardSettingsDialog } from "./BoardSettingsDialog";
export type {
  BoardThreadDrag,
  BoardViewPrefs,
  BoardViewProps,
} from "./BoardView";
export { default as BoardView } from "./BoardView";
export type { CleanupDialogProps } from "./CleanupDialog";
export { default as CleanupDialog } from "./CleanupDialog";
export type { EpicsDialogProps } from "./EpicsDialog";
export { default as EpicsDialog } from "./EpicsDialog";
export type {
  FinishTaskDialogProps,
  UnfinishedWork,
} from "./FinishTaskDialog";
export { default as FinishTaskDialog } from "./FinishTaskDialog";
export type { FinishTasksDialogProps } from "./FinishTasksDialog";
export { default as FinishTasksDialog } from "./FinishTasksDialog";
export type { FinishableTask } from "./finishList";
export type { LinkedTasksDialogProps } from "./LinkedTasksDialog";
export { default as LinkedTasksDialog } from "./LinkedTasksDialog";
export type { NewTaskDialogProps } from "./NewTaskDialog";
export { default as NewTaskDialog } from "./NewTaskDialog";
export type { StartTaskDialogProps } from "./StartTaskDialog";
export { default as StartTaskDialog } from "./StartTaskDialog";
export type { FloatingTaskCardProps } from "./TaskCard";
export { FloatingTaskCard } from "./TaskCard";
export type { TaskDetailsDialogProps, TaskThread } from "./TaskDetailsDialog";
export { default as TaskDetailsDialog } from "./TaskDetailsDialog";
export { EpicToken, PriorityBadge } from "./TaskMeta";
export type { TidyUpDialogProps } from "./TidyUpDialog";
export { default as TidyUpDialog } from "./TidyUpDialog";
export { EPIC_COLORS, hexTokenColor, STATUS_DOT } from "./taskColors";
export type { WorktreeQuestionProps } from "./WorktreeDialog";
export { default as WorktreeDialog } from "./WorktreeDialog";
