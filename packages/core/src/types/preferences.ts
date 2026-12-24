import type { PermissionLevel } from "./threads.ts";

// Wire shape of Rust's `preferences::Preferences` (camelCase). Rust owns the
// defaults and clamps every write, so treat a value read back as authoritative.
export interface Preferences {
  composeMode: boolean;
  composerMaxRows: number;
  transcriptWidth: "sm" | "md" | "lg" | "xl" | "full";
  collapseFinishedTurns: boolean;
  showNewThreadHints: boolean;
  onboardingDone: boolean;
  ideCommand: string;
  debugModeEnabled: boolean;
  debugShowIds: boolean;
  uiFontFamily: string;
  uiFontSize: number;
  codeFontFamily: string;
  codeFontSize: number;
  // Where board task threads sit in the nav panel's thread list.
  sidebarTaskThreads: "all" | "top" | "hide";
  // Nav panel threads grouped under their project, or one flat list.
  sidebarLayout: "project" | "flat";
  // Lines a terminal keeps above its screen (and saves for a restart).
  terminalScrollbackLines: number;
  // Global model defaults by thread role; empty means the backend's default.
  sideThreadDefaultBackend: string;
  sideThreadDefaultModel: string;
  sideThreadDefaultAgentMode: string;
  sideThreadDefaultEffort: string;
  sideThreadDefaultPermission: PermissionLevel;
  projectThreadDefaultBackend: string;
  projectThreadDefaultModel: string;
  projectThreadDefaultAgentMode: string;
  projectThreadDefaultEffort: string;
  projectThreadDefaultPermission: PermissionLevel;
  taskThreadDefaultBackend: string;
  taskThreadDefaultModel: string;
  taskThreadDefaultAgentMode: string;
  taskThreadDefaultEffort: string;
  taskThreadDefaultPermission: PermissionLevel;
  // Arms a thread's auto-resume as soon as it hits a usage limit, instead of
  // asking in the banner. On by default.
  autoResumeOnLimit: boolean;
  // Settings > Usage: the agents' quota bars at the foot of the nav panel.
  // On by default.
  showUsageInSidebar: boolean;
  // Settings > Usage > Limits' "Show in nav panel": the agents (registry ids)
  // whose card the nav panel shows, at most two; null until chosen (the first
  // two with a snapshot, `navPanelAgentIds`).
  sidebarUsageAgents: string[] | null;
  // Glob patterns the file-tree watcher ignores (Settings > Files).
  watcherExclude: string[];
  // The sites the Browser tab may open besides this computer's own servers
  // (Settings > Browser): hosts, `*.` in front for every subdomain too. Rust
  // normalises, dedupes and sorts it. Empty by default.
  browserAllowedSites: string[];
  // Desktop notifications (Settings > Threads > Notifications): the master
  // switch, one per trigger, sound, and flashing the taskbar icon.
  notificationsEnabled: boolean;
  notifyOnComplete: boolean;
  notifyOnAsk: boolean;
  notifyOnPermission: boolean;
  notifyOnError: boolean;
  notificationSound: boolean;
  notifyAttention: boolean;
}

export interface PreferencesSnapshot {
  preferences: Preferences;
  // False until the first write, which is when leftover localStorage values
  // from before preferences moved to Rust get copied over (see
  // `data/preferences.ts`'s `bootPreferences`).
  persisted: boolean;
}
