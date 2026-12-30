// The settings registry: the nav's groups and panels (label, icon, the
// subtitle under the panel heading) and the search catalog. Add a panel or a
// searchable setting here; the side nav, the panel heading and the search
// results all read from these lists. `settingsCatalog.test.ts` fails when a
// settings row has no search entry, or an entry points at a title that isn't
// there.

import type { IconType } from "@astryxdesign/core/Icon";
import {
  AppWindow,
  ArrowDownUp,
  Bell,
  Bot,
  Bug,
  CircleAlert,
  CircleCheck,
  Code,
  Eraser,
  ExternalLink,
  EyeOff,
  FileCode,
  Fingerprint,
  FolderTree,
  Gauge,
  Globe,
  Heart,
  Image as ImageIcon,
  Info,
  Keyboard,
  Laptop,
  Lightbulb,
  ListCollapse,
  MessageCircleQuestionMark,
  MessagesSquare,
  MoveHorizontal,
  MoveVertical,
  Radar,
  ScrollText,
  ShieldCheck,
  Smartphone,
  SquareCode,
  SquareKanban,
  SquareTerminal,
  TimerReset,
  Type,
  Wifi,
} from "lucide-react";

export type PanelId =
  | "agents"
  | "thread"
  | "board"
  | "usage"
  | "fonts"
  | "character"
  | "editor"
  | "files"
  | "terminal"
  | "browser"
  | "connectivity"
  | "debug"
  | "crashlog"
  | "about";

export interface PanelConfig {
  id: PanelId;
  label: string;
  icon: IconType;
  description: string;
}

export const PANEL_GROUPS: { label: string; panels: PanelConfig[] }[] = [
  {
    label: "Agents",
    panels: [
      {
        id: "agents",
        label: "Agents",
        icon: Bot,
        description:
          "The native and external agents the thread bar can pick from, which one new threads start on, and the default model per thread type.",
      },
    ],
  },
  {
    label: "Preferences",
    panels: [
      {
        id: "thread",
        label: "Threads",
        icon: MessagesSquare,
        description:
          "The message box, how turns fold, usage limits, worktrees and the nav panel.",
      },
      {
        id: "board",
        label: "Board",
        icon: SquareKanban,
        description: "How the projects' boards look on this computer.",
      },
      {
        id: "usage",
        label: "Usage",
        icon: Gauge,
        description:
          "Your agents' limits, what they spent, and the usage cards in the nav panel.",
      },
      {
        id: "fonts",
        label: "Fonts",
        icon: Type,
        description: "Families and sizes for interface and code text.",
      },
      {
        id: "character",
        label: "Sanrio",
        icon: Heart,
        description: "A Sanrio character's colours, wording and artwork.",
      },
      {
        id: "editor",
        label: "External editor",
        icon: SquareCode,
        description: "What the top bar's Open button runs.",
      },
      {
        id: "files",
        label: "Files",
        icon: FolderTree,
        description: "How files open, and what the Files tab watches.",
      },
      {
        id: "terminal",
        label: "Terminal",
        icon: SquareTerminal,
        description: "How much output terminal tabs keep.",
      },
      {
        id: "browser",
        label: "Browser",
        icon: Globe,
        description:
          "What the browser tab runs in, the sites it opens and their data.",
      },
      {
        id: "connectivity",
        label: "Connectivity",
        icon: Smartphone,
        description: "Phones that answer your agents from elsewhere.",
      },
      {
        id: "debug",
        label: "Debug",
        icon: Bug,
        description: "Tools for inspecting ai leash itself.",
      },
    ],
  },
  {
    label: "App",
    panels: [
      {
        id: "crashlog",
        label: "Crash log",
        icon: CircleAlert,
        description: "Crashes ai leash recorded, for bug reports.",
      },
      {
        id: "about",
        label: "About",
        icon: Info,
        description: "Version and source.",
      },
    ],
  },
];

export const PANELS: PanelConfig[] = PANEL_GROUPS.flatMap((g) => g.panels);

export function panelConfig(id: PanelId): PanelConfig {
  return PANELS.find((p) => p.id === id) ?? PANELS[0];
}

/** A kind of thread with its own default agent, model, effort and permission,
 * by the preference that has them. */
export interface ThreadDefaultRole {
  kind: "sideThreads" | "projectThreads" | "taskThreads";
  title: string;
  description: string;
}

export const THREAD_DEFAULT_ROLES: ThreadDefaultRole[] = [
  {
    kind: "sideThreads",
    title: "Side thread",
    description: "Used when a side thread has no explicit choice.",
  },
  {
    kind: "projectThreads",
    title: "Project thread",
    description: "Used when a project thread has no explicit choice.",
  },
  {
    kind: "taskThreads",
    title: "Task and other threads",
    description: "Used when a task or any other thread has no explicit choice.",
  },
];

export interface SearchableSetting {
  title: string;
  description: string;
  panel: PanelId;
  icon: IconType;
  /** The card or row title to scroll to, when it isn't `title`. */
  row?: string;
  /** Extra words people reach for that aren't on the label. */
  keywords?: string;
}

/** The message box's shortcuts as this platform writes them ("Enter",
 * "⌘Enter"); the app formats them. */
export interface ComposeKeys {
  enter: string;
  newLine: string;
  send: string;
}

/**
 * The search catalog — a list rather than something derived from the rendered
 * rows, so a setting stays findable by the words people actually use.
 */
export const searchableSettings = (keys: ComposeKeys): SearchableSetting[] => [
  {
    title: "Agents",
    description: "Add, edit, turn off or delete an agent",
    panel: "agents",
    icon: Bot,
    keywords:
      "ollama acp claude copilot gemini openai api key provider backend host base url launch command iteration limit context size max output tokens temperature turn off check connection test",
  },
  {
    title: "Default agent",
    description: "The agent a new thread starts on unless you pick another",
    panel: "agents",
    icon: Bot,
    keywords: "default agent new threads make default",
  },
  {
    title: "Default model per thread type",
    description:
      "Model, effort, mode and permission level for each kind of thread",
    panel: "agents",
    icon: Bot,
    row: "Default model, effort and permission level",
    keywords:
      "default backend agent model effort thinking reasoning mode permission level ask bypass side thread project thread task thread other threads sub-agent",
  },
  {
    title: "Compose mode",
    description: `${keys.enter} adds a new line, ${keys.send} sends`,
    panel: "thread",
    icon: Keyboard,
    keywords: "send enter shortcut",
  },
  {
    title: "Max transcript width",
    description:
      "Choose how wide the transcript, message box and Markdown previews can grow",
    panel: "thread",
    icon: MoveHorizontal,
    keywords: "thread messages layout full wide file document",
  },
  {
    title: "Collapse the agent's steps",
    description: "Fold what the agent has done into one row",
    panel: "thread",
    icon: ListCollapse,
    keywords: "finished turns worked for earlier running tool calls",
  },
  {
    title: "New-thread hints",
    description: "Show a tip when a new thread opens",
    panel: "thread",
    icon: Lightbulb,
    row: "Show hints",
    keywords: "tips suggestions hide",
  },
  {
    title: "Max message box height",
    description: "Lines the message box grows to before it scrolls",
    panel: "thread",
    icon: MoveVertical,
    keywords: "composer rows lines",
  },
  {
    title: "Resume automatically when a limit resets",
    description: "Pick a thread back up once its usage limit resets",
    panel: "thread",
    icon: TimerReset,
    keywords: "rate limit usage limit auto resume continue reset claude quota",
  },
  {
    title: "Show usage in the nav panel",
    description: "A card per agent with its main limits, above Settings",
    panel: "usage",
    icon: Gauge,
    keywords: "quota limits rate limit bars nav panel cards claude copilot",
  },
  {
    title: "Limits",
    description: "Every limit each agent reported, with reset times",
    panel: "usage",
    icon: Gauge,
    keywords:
      "quota rate limit usage 5-hour weekly monthly premium requests reset",
  },
  {
    title: "Spend",
    description: "Cost, premium requests and AI credits by day, week or month",
    panel: "usage",
    icon: Gauge,
    keywords:
      "usage cost money dollars tokens turns premium requests ai credits chart breakdown project model agent ledger",
  },
  {
    title: "Desktop notifications",
    description: "Notify when a thread finishes or needs you",
    panel: "thread",
    icon: Bell,
    row: "Show notifications",
    keywords:
      "notify notification alert desktop os finished done permission question ask failed error usage limit rate limit sound taskbar dock badge attention",
  },
  {
    title: "Nav panel threads",
    description: "Group threads under their project, or one flat list",
    panel: "thread",
    icon: FolderTree,
    row: "Threads",
    keywords: "layout flat grouped project list",
  },
  {
    title: "Task threads in the nav panel",
    description: "Mixed in, grouped at the top, or hidden",
    panel: "thread",
    icon: SquareKanban,
    row: "Task threads",
    keywords: "board hide group nav panel",
  },
  {
    title: "Default sort",
    description: "The order a board's tasks are in",
    panel: "board",
    icon: ArrowDownUp,
    keywords:
      "order newest oldest created updated untouched manual tasks columns kanban",
  },
  {
    title: "Show tool names",
    description: "Names beside the icons of the board's toolbar",
    panel: "board",
    icon: Type,
    keywords: "labels text icons buttons toolbar group sort tidy epics kanban",
  },
  {
    title: "Interface font",
    description: "Family and size of normal text",
    panel: "fonts",
    icon: Type,
    row: "Interface text",
    keywords: "text size typeface",
  },
  {
    title: "Code font",
    description: "Family and size of code, terminals and the editor",
    panel: "fonts",
    icon: Code,
    row: "Code text",
    keywords: "monospace text size typeface terminal",
  },
  {
    title: "Character theme",
    description: "A Sanrio character's colours and wording",
    panel: "character",
    icon: Heart,
    row: "Who are you today?",
    keywords:
      "sanrio hello kitty my melody kuromi cinnamoroll pompompurin pochacco keroppi colour color light",
  },
  {
    title: "Character image",
    description: "Your own image for the nav panel and new threads",
    panel: "character",
    icon: ImageIcon,
    row: "Your image",
    keywords: "sanrio artwork picture wallpaper upload",
  },
  {
    title: "Find character artwork",
    description: "Sanrio's character wallpapers",
    panel: "character",
    icon: ExternalLink,
    row: "Find artwork",
    keywords: "sanrio wallpapers download",
  },
  {
    title: "Editor command",
    description: "The command the Open button runs",
    panel: "editor",
    icon: SquareCode,
    row: "Command",
    keywords: "ide vscode code zed cursor open",
  },
  {
    title: "HTML files open by default as",
    description: "Preview the page, or open its source in the editor",
    panel: "files",
    icon: FileCode,
    keywords: "html htm page browser preview source editor open files",
  },
  {
    title: "Excluded from watching",
    description: "Glob patterns the Files tab doesn't watch for changes",
    panel: "files",
    icon: EyeOff,
    keywords:
      "file watcher exclude ignore glob patterns watcherexclude vs code node_modules build output",
  },
  {
    title: "Terminal scrollback",
    description: "Lines a terminal keeps and restores after a restart",
    panel: "terminal",
    icon: ScrollText,
    row: "Scrollback",
    keywords: "history buffer lines output shell",
  },
  {
    title: "Browser program",
    description: "The browser on this computer that the browser tab runs in",
    panel: "browser",
    icon: AppWindow,
    keywords:
      "chrome chromium brave edge executable binary path web engine website",
  },
  {
    title: "Allowed sites",
    description: "The only sites the browser tab opens, besides localhost",
    panel: "browser",
    icon: ShieldCheck,
    keywords:
      "allow list allowlist whitelist block blocked domain host url web website page subdomain wildcard security",
  },
  {
    title: "Clear browsing data",
    description: "Delete the browser tab's cookies, storage and cache",
    panel: "browser",
    icon: Eraser,
    keywords: "sign out log out logins sessions history web website",
  },
  {
    title: "Device name",
    description: "What other devices call this computer",
    panel: "connectivity",
    icon: Laptop,
    keywords: "hostname computer name phone mobile android remote",
  },
  {
    title: "Allow connections from other devices",
    description: "Paired phones can connect and new ones can ask to pair",
    panel: "connectivity",
    icon: Wifi,
    keywords:
      "phone pairing request network wifi lan tailscale server port listen address mobile android remote",
  },
  {
    title: "Let other devices find this computer",
    description: "Announces it on the local network to the phone app",
    panel: "connectivity",
    icon: Radar,
    keywords:
      "phone discover discoverable discovery mdns lan wifi network mobile android remote",
  },
  {
    title: "Send to phones: thread finished",
    row: "Send to phones",
    description: "Tell the phone when an agent finishes its turn",
    panel: "connectivity",
    icon: CircleCheck,
    keywords: "notification done complete mobile android remote",
  },
  {
    title: "Send to phones: thread failed",
    row: "Send to phones",
    description: "Tell the phone when a turn ends in an error",
    panel: "connectivity",
    icon: CircleAlert,
    keywords: "notification error mobile android remote",
  },
  {
    title: "Send to phones: usage limit reached",
    row: "Send to phones",
    description: "Tell the phone when a thread is rate-limited",
    panel: "connectivity",
    icon: Gauge,
    keywords: "notification rate limit quota reset mobile android remote",
  },
  {
    title: "Send to phones: questions and permission requests",
    row: "Send to phones",
    description: "Answer them from the phone",
    panel: "connectivity",
    icon: MessageCircleQuestionMark,
    keywords:
      "notification prompts ask approve approval full screen takeover mobile android remote",
  },
  {
    title: "Paired devices",
    description:
      "The phones that may connect, what each may do, and removing one",
    panel: "connectivity",
    icon: Smartphone,
    keywords:
      "phones pair revoke forget disconnect access permission read write control terminal command mobile android remote",
  },
  {
    title: "Debug mode",
    description: "The ACP Events panel and its button",
    panel: "debug",
    icon: Bug,
    keywords: "acp events log",
  },
  {
    title: "Show IDs in the top bar",
    description: "Project, thread and ACP session ids",
    panel: "debug",
    icon: Fingerprint,
  },
  {
    title: "Crash log",
    description: "Panics and errors, for bug reports",
    panel: "crashlog",
    icon: CircleAlert,
    row: "Recorded crashes",
    keywords: "error panic",
  },
  {
    title: "Version",
    description: "Version, commit and source code",
    panel: "about",
    icon: Info,
    keywords: "about github build commit app id website source",
  },
];

/** Every word of the query appears somewhere in the setting's title,
 * description, keywords or panel name, so "summarize work" finds
 * "Summarise work…" through its keyword plus its title. */
export function settingMatchesSearch(
  setting: SearchableSetting,
  normalizedQuery: string,
): boolean {
  const text = [
    setting.title,
    setting.description,
    setting.keywords ?? "",
    panelConfig(setting.panel).label,
  ]
    .join(" ")
    .toLowerCase();
  return normalizedQuery
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
}
