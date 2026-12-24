// `@ai-leash/ui/mobile`: the phone app's screens. Each fills its window and
// takes data and callbacks, as every view here does; the rows and prompts in
// them are the desktop's own.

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
export type { ComputersSheetProps } from "./ComputersSheet";
export { ComputersSheet } from "./ComputersSheet";
export type { ConnectScreenProps, FoundComputer } from "./ConnectScreen";
export { ConnectScreen } from "./ConnectScreen";
export type { CheckoutPick } from "./checkoutPick";
export type { MobileComputer, MobileConnection } from "./computers";
export type { MessageBoxProps, MessageUpload } from "./MessageBox";
export type {
  MobileAccess,
  MobileSettingsScreenProps,
} from "./MobileSettingsScreen";
export { MobileSettingsScreen } from "./MobileSettingsScreen";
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
export type {
  ThreadScreenProps,
  ThreadSheet,
  ThreadWriting,
} from "./ThreadScreen";
export { ThreadScreen } from "./ThreadScreen";
export type { ThreadsScreenProps } from "./ThreadsScreen";
export { ThreadsScreen } from "./ThreadsScreen";
export type { ThreadsView } from "./threadRows";
