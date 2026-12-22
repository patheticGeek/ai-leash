// `@ai-leash/ui/nav`: the nav panel. `NavPanel` is the whole of it; an app
// adds live data to its rows by wrapping `ThreadRow`, `ProjectRow` and
// `BoardRow`.

export type { BoardRowProps } from "./BoardRow";
export { BoardRow } from "./BoardRow";
export type { NavLayout, NavTaskThreads } from "./NavFilterMenu";
export type {
  NavPanelProps,
  NavProject,
  NavThreadActions,
} from "./NavPanel";
export { NavPanel } from "./NavPanel";
export type { ProjectHoverCardProps } from "./ProjectHoverCard";
export { ProjectHoverCard } from "./ProjectHoverCard";
export type { ProjectRowProps } from "./ProjectRow";
export { ProjectRow } from "./ProjectRow";
export type { ThreadHoverCardProps } from "./ThreadHoverCard";
export { ThreadHoverCard } from "./ThreadHoverCard";
export type { ThreadRowProps } from "./ThreadRow";
export { ThreadRow } from "./ThreadRow";
export type { ThreadActivity, ThreadAttentionKind } from "./threadActivity";
