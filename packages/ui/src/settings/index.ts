// `@ai-leash/ui/settings`: the Settings dialog, its panels and the first-run
// setup. Each panel takes the values it shows and a change callback; the app
// reads and saves them.

export { AboutSettings } from "./AboutSettings";
export type { AddKind, SetupCli } from "./AgentSetup";
export { AgentSetup } from "./AgentSetup";
export type { AgentsSettingsProps } from "./AgentsSettings";
export { AgentsSettings } from "./AgentsSettings";
export { BoardSettings } from "./BoardSettings";
export type { BrowserSettingsProps } from "./BrowserSettings";
export { BrowserSettings } from "./BrowserSettings";
export type { CharacterSettingsProps } from "./CharacterSettings";
export { CharacterSettings } from "./CharacterSettings";
export type { ConnectivitySettingsProps } from "./ConnectivitySettings";
export { ConnectivitySettings } from "./ConnectivitySettings";
export { CrashLogSettings } from "./CrashLogSettings";
export { DebugSettings } from "./DebugSettings";
export { EditorSettings } from "./EditorSettings";
export { FilesSettings } from "./FilesSettings";
export { FontsSettings } from "./FontsSettings";
export { NewThreadsCards, ThreadDefaultsRow } from "./NewThreadsCards";
export { OnboardingDialog } from "./OnboardingDialog";
export type { PreferencesProps } from "./preferencesProps";
export type { SettingsDialogProps } from "./SettingsDialog";
export { SettingsDialog } from "./SettingsDialog";
export type {
  ComposeKeys,
  PanelId,
  SearchableSetting,
  ThreadDefaultRole,
} from "./settingsCatalog";
export {
  PANELS,
  searchableSettings,
  THREAD_DEFAULT_ROLES,
} from "./settingsCatalog";
export { TerminalSettings } from "./TerminalSettings";
export { ThreadBehaviourCards, ThreadSettings } from "./ThreadSettings";
export type { SpendReport } from "./UsageSettings";
export { UsageSettings } from "./UsageSettings";
