import {
  Bot,
  ClipboardList,
  Eye,
  FileDiff,
  FileText,
  FolderTree,
  Globe,
  type LucideIcon,
  MessageSquare,
  MessagesSquare,
  Play,
  SquareKanban,
  SquareTerminal,
  Terminal,
  Zap,
} from "lucide-react";
import type { ReactNode } from "react";
import { createElement } from "react";
import { useThreadRow } from "../../data/threads";
import type { ShortcutId } from "../../lib/shortcuts";
import {
  type PanelTabKind,
  type TabKind,
  useAppStore,
  type WorkspaceTab,
} from "../../store";
import BoardTab from "../board/BoardTab";
import ProjectThreadTab from "../board/ProjectThreadTab";
import BrowserTab from "../browser/BrowserTab";
import DiffTab from "../diff/DiffTab";
import PlanTab from "../plan/PlanTab";
import HtmlPreviewTab from "../preview/HtmlPreviewTab";
import ActionsTab from "../side-panel/tabs/ActionsTab";
import ActionTerminalTab from "../side-panel/tabs/ActionTerminalTab";
import BgTerminalTab from "../side-panel/tabs/BgTerminalTab";
import FileTab from "../side-panel/tabs/FileTab";
import FileTree from "../side-panel/tabs/FileTree";
import SubAgentsTab from "../side-panel/tabs/SubAgentsTab";
import TerminalPanel from "../side-panel/tabs/TerminalPanel";
import SideThreadTab from "../thread/SideThreadTab";
import SubAgentThreadTab from "../thread/SubAgentThreadTab";
import ThreadStreamKeeper from "../thread/ThreadStreamKeeper";
import ThreadView from "../thread/ThreadView";
import { fileIcon } from "./fileIcon";

// A project's board thread shows its board here, and the thread in a tab of its
// own (`projectthread`); every other thread is just its thread.
function PrimaryThreadTab() {
  const threadId = useAppStore((s) => s.activeThreadId);
  const projectRoot = useAppStore((s) => s.projectRoot);
  const isBoard = useThreadRow(threadId)?.isBoard;
  // `projectRoot` is null for a thread with no project; a board always has one.
  if (isBoard) return projectRoot && createElement(BoardTab, { projectRoot });
  return createElement(ThreadView, { threadId, projectRoot });
}

// A recently opened thread kept mounted (`keptThreads` in the store), shown in
// the primary tab while it's the open thread and kept hidden, its
// stream still listening, after you switch away. See `TabContentHost`.
export function KeptThread({
  threadId,
  projectRoot,
}: {
  threadId: string;
  projectRoot: string | null;
}) {
  return createElement(ThreadView, { threadId, projectRoot });
}

// How a tab kind's content is mounted, in whichever area (centre or side)
// the tab is in — see `TabContent.tsx`:
//  - "keep-mounted-per-tab": rendered for every open tab of this kind,
//    kept in the DOM (hidden via CSS) even while inactive, and carried
//    across areas without remounting when the tab is dragged between
//    them. Required for kinds whose component holds live state that an
//    unmount would kill (terminal/action: xterm + PTY stream; primary/
//    subagent: a streaming transcript and its scroll position; filetree:
//    no live state today, but kept mounted for the same "don't rebuild on
//    every tab switch" treatment it's always had). terminal/action can have multiple
//    simultaneous tab instances; filetree only ever has one, but is
//    looked up the same way (`panelTabs.filter(...)` naturally yields at
//    most one filetree tab, since `panelTabIdFor` gives it a fixed id).
//  - "active-only": rendered only while its tab is the single active tab,
//    unmounted otherwise. For kinds whose component reads its content
//    from the store by current state (active file path, sub-agent list,
//    action list) rather than holding irreplaceable local state, so
//    remounting on tab-switch is harmless.
export type PanelMountMode = "keep-mounted-per-tab" | "active-only";

export interface TabKindDef {
  kind: TabKind;
  /** Tab content for one open tab of this kind. */
  render: (tab: WorkspaceTab) => ReactNode;
  mountMode: PanelMountMode;
  /** A keep-mounted tab of this kind is paused while hidden: wrapped in
   * React's `<Activity mode="hidden">`, so it stops re-rendering and its
   * effects are torn down until it shows again (see `TabContentHost`). Only
   * for kinds whose live state survives that — a terminal's shell and xterm
   * live in `lib/terminalSessions.ts`, an Action's output is replayed from
   * the run (`attachRunOutput`), the file tree is all query cache, and a
   * thread's stream lives in `data/threadStreams.ts`, held open by `keepAlive`
   * while the tab is hidden. */
  pauseWhenHidden?: true;
  /** Rendered beside a paused tab's content, outside its `<Activity>`, so it
   * stays live while the tab is hidden — a thread's `ThreadStreamKeeper`, which
   * keeps its stream listening. */
  keepAlive?: (tab: WorkspaceTab) => ReactNode;
  /** Whether this kind should appear as a tile in TabPicker's "+" menu.
   * false for kinds only ever opened programmatically (clicking a file,
   * running an Action). */
  openableFromPicker: boolean;
  /** Picker tile copy — only meaningful when openableFromPicker is true. */
  label?: string;
  hint?: string;
  /** Shown before the tab's title in the strip (and on its picker tile). */
  icon: LucideIcon;
}

export const TAB_KINDS: Record<TabKind, TabKindDef> = {
  primary: {
    kind: "primary",
    render: () => createElement(PrimaryThreadTab),
    mountMode: "keep-mounted-per-tab",
    pauseWhenHidden: true,
    keepAlive: () => createElement(ThreadStreamKeeper, { active: true }),
    openableFromPicker: false,
    icon: MessageSquare,
  },
  // A project's board thread, beside its Board tab. Keep-mounted: a live thread.
  projectthread: {
    kind: "projectthread",
    render: (tab) => createElement(ProjectThreadTab, { tab }),
    mountMode: "keep-mounted-per-tab",
    pauseWhenHidden: true,
    keepAlive: () => createElement(ThreadStreamKeeper, { active: true }),
    openableFromPicker: false,
    icon: MessageSquare,
  },
  subagent: {
    kind: "subagent",
    render: (tab) =>
      tab.subThreadId
        ? createElement(SubAgentThreadTab, { subThreadId: tab.subThreadId })
        : null,
    mountMode: "keep-mounted-per-tab",
    pauseWhenHidden: true,
    keepAlive: (tab) =>
      createElement(ThreadStreamKeeper, { threadId: tab.subThreadId }),
    openableFromPicker: false,
    icon: Bot,
  },
  filetree: {
    kind: "filetree",
    render: () => createElement(FileTree),
    mountMode: "keep-mounted-per-tab",
    pauseWhenHidden: true,
    openableFromPicker: true,
    label: "Files",
    hint: "Browse project files",
    icon: FolderTree,
  },
  terminal: {
    kind: "terminal",
    render: (tab) =>
      createElement(TerminalPanel, {
        tabId: tab.id,
        initialCommand: tab.command,
      }),
    mountMode: "keep-mounted-per-tab",
    pauseWhenHidden: true,
    openableFromPicker: true,
    label: "Terminal",
    hint: "Start a shell in this project",
    icon: SquareTerminal,
  },
  subagents: {
    kind: "subagents",
    render: () => createElement(SubAgentsTab),
    mountMode: "active-only",
    openableFromPicker: true,
    label: "Sub-agents",
    hint: "Watch running sub-agent jobs",
    icon: Bot,
  },
  actions: {
    kind: "actions",
    render: () => createElement(ActionsTab),
    mountMode: "active-only",
    openableFromPicker: true,
    label: "Actions",
    hint: "Run and manage project actions",
    icon: Zap,
  },
  // Active-only: it reads everything from the git-diff query cache, and
  // hidden it would keep refreshing on every file change for nothing.
  diff: {
    kind: "diff",
    render: () => createElement(DiffTab),
    mountMode: "active-only",
    openableFromPicker: true,
    label: "Diff",
    hint: "Review what changed in this checkout",
    icon: FileDiff,
  },
  // The thread's plan-mode proposal, with Approve / Reject while the agent
  // waits on it. Only ever opened by a plan (`openPlanTab` when one arrives
  // for approval, or the transcript row's Open), never from the tab
  // chooser. Keep-mounted and paused while hidden, so feedback being
  // written survives a switch to another tab; it reads the stream.
  plan: {
    kind: "plan",
    render: () => createElement(PlanTab),
    mountMode: "keep-mounted-per-tab",
    pauseWhenHidden: true,
    openableFromPicker: false,
    label: "Plan",
    icon: ClipboardList,
  },
  // Keep-mounted: a live thread, like a sub-agent's. Each pick of its tile
  // opens a new one, for the thread on screen (`openPanelTab`).
  sidethread: {
    kind: "sidethread",
    render: (tab) => createElement(SideThreadTab, { tab }),
    mountMode: "keep-mounted-per-tab",
    pauseWhenHidden: true,
    keepAlive: (tab) =>
      createElement(ThreadStreamKeeper, { threadId: tab.sideThreadId }),
    openableFromPicker: true,
    label: "Side thread",
    hint: "Ask a side question about this thread",
    icon: MessagesSquare,
  },
  // A website, in a browser that Rust runs (`lib/browserPages.ts`), which lives
  // on while the tab is hidden: pausing it ends the effect that fetches the
  // page's pictures. Each pick opens a new one.
  browser: {
    kind: "browser",
    render: (tab) => createElement(BrowserTab, { tab }),
    mountMode: "keep-mounted-per-tab",
    pauseWhenHidden: true,
    openableFromPicker: true,
    label: "Browser",
    hint: "Open a website or your dev server",
    icon: Globe,
  },
  // The page of this thread's agent, or of a sub-agent's. It lives as long as
  // the agent wants it, with or without a tab.
  agentbrowser: {
    kind: "agentbrowser",
    render: (tab) => createElement(BrowserTab, { tab }),
    mountMode: "keep-mounted-per-tab",
    pauseWhenHidden: true,
    openableFromPicker: true,
    label: "Agent's browser",
    hint: "Watch the page the agent uses",
    icon: Bot,
  },
  file: {
    kind: "file",
    render: (tab) =>
      tab.path ? createElement(FileTab, { path: tab.path }) : null,
    mountMode: "active-only",
    openableFromPicker: false,
    // A code file or image swaps this for FileCode or FileImage — see
    // `fileIcon`.
    icon: FileText,
  },
  // Active-only: moving an iframe in the DOM reloads it anyway, and its
  // HTML (or file path) lives on the tab.
  preview: {
    kind: "preview",
    render: (tab) => createElement(HtmlPreviewTab, { tab }),
    mountMode: "active-only",
    openableFromPicker: false,
    icon: Eye,
  },
  action: {
    kind: "action",
    render: (tab) =>
      tab.path
        ? createElement(ActionTerminalTab, { actionId: tab.path })
        : null,
    mountMode: "keep-mounted-per-tab",
    pauseWhenHidden: true,
    openableFromPicker: false,
    icon: Play,
  },
  // One agent background terminal's output; `path` is its id. Keep-mounted
  // like an Action's output tab: an xterm following a live stream.
  bgterminal: {
    kind: "bgterminal",
    render: (tab) =>
      tab.path ? createElement(BgTerminalTab, { terminalId: tab.path }) : null,
    mountMode: "keep-mounted-per-tab",
    openableFromPicker: false,
    icon: Terminal,
  },
};

/** The icon before a tab's title: its kind's, `fileIcon` for a file, or the
 * board's for the primary tab of a project's board view (`isBoard`). */
export function tabIcon(tab: WorkspaceTab, isBoard = false): LucideIcon {
  if (tab.kind === "file" && tab.path) return fileIcon(tab.path);
  if (tab.kind === "preview" && tab.path) return Globe;
  if (tab.kind === "primary" && isBoard) return SquareKanban;
  return TAB_KINDS[tab.kind].icon;
}

/** Kinds shown as tiles in TabPicker, in registry-declaration order. */
export const PICKER_TAB_KINDS = Object.values(TAB_KINDS).filter(
  (def) => def.openableFromPicker,
) as (TabKindDef & { kind: PanelTabKind })[];

// The side-panel tools with a shortcut (⌃⇧F, T, S, A, D, C, B), in the
// tab chooser's order. The ones for a terminal, a side thread and a browser open
// a new one each time.
export const PANEL_TOOL_SHORTCUTS: [ShortcutId, PanelTabKind][] = [
  ["openFiles", "filetree"],
  ["openTerminal", "terminal"],
  ["openSubAgents", "subagents"],
  ["openActions", "actions"],
  ["openDiff", "diff"],
  ["newSideThread", "sidethread"],
  ["openBrowser", "browser"],
];
