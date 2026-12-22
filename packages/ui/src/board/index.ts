// `@ai-leash/ui/board`: a project's board. `BoardView` is the whole of it
// (toolbar, columns, swimlanes, drag and keyboard); the smaller pieces are
// for the other places that show a task (the task window, the nav panel).

export type {
  BoardThreadDrag,
  BoardViewPrefs,
  BoardViewProps,
  TaskMove,
} from "./BoardView";
export { default as BoardView } from "./BoardView";
export type { FloatingTaskCardProps } from "./TaskCard";
export { FloatingTaskCard } from "./TaskCard";
export { EpicToken, PriorityBadge } from "./TaskMeta";
export { EPIC_COLORS, hexTokenColor, STATUS_DOT } from "./taskColors";
