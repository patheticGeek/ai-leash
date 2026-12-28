// `@ai-leash/ui/composer`: the dock under a transcript. `ComposerView` is the
// whole of it, controlled by the app; the pieces around it are the checkout
// bar (`CheckoutBar`), the new-thread screen (`NewThreadHero`,
// `StartsWithRow`), and the model, effort and permission pickers, which
// settings and the task dialog show too.

export type { PendingAttachment } from "./AttachmentsDrawer";
export type { ComposerToolbarProps } from "./ComposerToolbar";
export type {
  ComposerAttachments,
  ComposerKeyHints,
  ComposerMentions,
  ComposerQueue,
  ComposerReview,
  ComposerViewProps,
} from "./ComposerView";
export { default as ComposerView } from "./ComposerView";
export type { ContextUsageProps } from "./ContextUsage";
export type { BranchPickerProps } from "./checkout/BranchPicker";
export type { CheckoutBarProps } from "./checkout/CheckoutBar";
export { default as CheckoutBar } from "./checkout/CheckoutBar";
export type { WorktreePickerProps } from "./checkout/WorktreePicker";
export { default as EffortPickerPopover } from "./EffortPickerPopover";
export type { PickerDefault, PickerOption } from "./ModelPickerPopover";
export { default as ModelPickerPopover } from "./ModelPickerPopover";
export type { MentionOption } from "./mentionOption";
export { mentionOptionText } from "./mentionOption";
export type { MessageFieldHandle } from "./messageField/editor";
export type {
  HeroHint,
  HeroProject,
  NewThreadHeroProps,
} from "./NewThreadHero";
export { default as NewThreadHero } from "./NewThreadHero";
export { default as PermissionModePopover } from "./PermissionModePopover";
export type { PermissionModeOption } from "./permissionModes";
export { PERMISSION_LEVEL_OPTIONS } from "./permissionModes";
export { default as StartsWithRow } from "./StartsWithRow";
export type { ThreadDrop } from "./ThreadDropDrawer";
