// `@ai-leash/ui/thread`: a thread's transcript and what sits around it. The
// transcript itself (`ThreadTranscript`), its states and rows; the banner
// stack above the composer (`ThreadBanners`); the prompts that wait on the
// user (`PermissionPrompt`, `ElicitationPrompt`) and the plan view
// (`PlanView`); the panel that lays a thread out (`ThreadPanel`, and a side
// thread's and a sub-agent's); and the pieces the composer shares with them.

export type { Presence } from "../primitives/usePresence";
export { presenceXstyle, usePresence } from "../primitives/usePresence";
export {
  default as AttachmentChips,
  PendingThumbnail,
} from "./AttachmentChips";
export { commandIcon, isLocalCommand } from "./commandIcon";
export { COMPOSER_INSET_VAR } from "./composerInset";
export type { ElicitationPromptProps } from "./ElicitationPrompt";
export { default as ElicitationPrompt } from "./ElicitationPrompt";
export { default as MenuRow } from "./MenuRow";
export type { PermissionPromptProps } from "./PermissionPrompt";
export { default as PermissionPrompt } from "./PermissionPrompt";
export { default as PlanView } from "./PlanView";
export type { PromptQueue } from "./PromptCard";
export { ButtonKbd, default as PromptCard } from "./PromptCard";
export type { QuoteActions, QuoteSelectionProps } from "./QuoteSelection";
export { default as QuoteSelection } from "./QuoteSelection";
export type { RunningBannerProps } from "./RunningBanner";
export { default as RunningBanner } from "./RunningBanner";
export {
  SideThreadEmpty,
  SideThreadError,
  SideThreadLine,
  SideThreadLoading,
} from "./SideThread";
export type { SubAgentPanelProps } from "./SubAgentPanel";
export { default as SubAgentPanel } from "./SubAgentPanel";
export type { ThreadBannersProps } from "./ThreadBanners";
export { default as ThreadBanners } from "./ThreadBanners";
export type { ThreadPanelProps } from "./ThreadPanel";
export { default as ThreadPanel } from "./ThreadPanel";
export type { ThreadTranscriptProps } from "./ThreadTranscript";
export { default as ThreadTranscript } from "./ThreadTranscript";
export { PlanDetail, PlanItemIcon } from "./ToolDetail";
export type { TranscriptNoticesProps } from "./TranscriptNotices";
export { default as TranscriptState } from "./TranscriptState";
export type {
  ResolvedThread,
  ResolveThreadProps,
  StaticThread,
  ThreadSource,
  ThreadSurface,
  ThreadTarget,
} from "./threadSurface";
export { NO_SURFACE, staticThreads, threadSourceText } from "./threadSurface";
export { transcriptWidthStyles } from "./transcriptWidth.stylex";
export type { ComposerInset } from "./useComposerInset";
export { useComposerInset } from "./useComposerInset";
export { useHostClock } from "./useHostClock";
export type { OlderMessages } from "./useOlderMessages";
export type { RateLimit } from "./useRateLimitText";
export { useTurnDurations } from "./useTurnDurations";
