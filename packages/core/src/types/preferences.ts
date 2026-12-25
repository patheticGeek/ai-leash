import type { PermissionLevel } from "./threads.ts";

// The preferences: wire shapes of Rust's `preferences.rs` (camelCase). Rust owns
// the defaults and clamps every write, so treat a value read back as
// authoritative.

/** What's about the threads and their agents, or this computer: the same from
 * wherever they're used, so a phone can change them too. */
export interface HostPreferences {
  onboardingDone: boolean;
  ideCommand: string;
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
  // Glob patterns the file-tree watcher ignores (Settings > Files).
  watcherExclude: string[];
}

/** How the desktop app's window looks and behaves. A phone has its own. */
export interface DevicePreferences {
  composeMode: boolean;
  composerMaxRows: number;
  transcriptWidth: "sm" | "md" | "lg" | "xl" | "full";
  collapseFinishedTurns: boolean;
  showNewThreadHints: boolean;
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
  // Settings > Usage: the agents' quota bars at the foot of the nav panel.
  // On by default.
  showUsageInSidebar: boolean;
  // Settings > Usage > Limits' "Show in nav panel": the agents (registry ids)
  // whose card the nav panel shows, at most two; null until chosen (the first
  // two with a snapshot, `navPanelAgentIds`).
  sidebarUsageAgents: string[] | null;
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

/** Both, as the desktop's window uses them. */
export interface Preferences extends HostPreferences, DevicePreferences {}
