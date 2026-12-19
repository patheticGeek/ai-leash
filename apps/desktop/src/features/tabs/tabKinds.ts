import {
  Bot,
  ClipboardList,
  Eye,
  FileDiff,
  FileText,
  FolderTree,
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
import { useConversation } from "../../data/conversations";
import type { ShortcutId } from "../../lib/shortcuts";
import {
  type PanelTabKind,
  type TabKind,
  useAppStore,
  type WorkspaceTab,
} from "../../store";
import BoardTab from "../board/BoardTab";
import ProjectChatTab from "../board/ProjectChatTab";
import ChatPanel from "../chat/ChatPanel";
import ChatStreamKeeper from "../chat/ChatStreamKeeper";
import SideChatTab from "../chat/SideChatTab";
import SubAgentChatTab from "../chat/SubAgentChatTab";
import DiffTab from "../diff/DiffTab";
import PlanTab from "../plan/PlanTab";
import HtmlPreviewTab from "../preview/HtmlPreviewTab";
import ActionsTab from "../sidebar/tabs/ActionsTab";
import ActionTerminalTab from "../sidebar/tabs/ActionTerminalTab";
import BgTerminalTab from "../sidebar/tabs/BgTerminalTab";
import FileTab from "../sidebar/tabs/FileTab";
import FileTree from "../sidebar/tabs/FileTree";
import SubAgentsTab from "../sidebar/tabs/SubAgentsTab";
import TerminalPanel from "../sidebar/tabs/TerminalPanel";
import { fileIcon } from "./fileIcon";

// A project's board chat shows its board here, and the chat in a tab of its
// own (`projectchat`); every other conversation is just its chat.
function PrimaryChatTab() {
  const sessionId = useAppStore((s) => s.activeSessionId);
  const projectRoot = useAppStore((s) => s.projectRoot);
  const isBoard = useConversation(sessionId)?.role === "project";
  // `projectRoot` is null for a chat with no project; a board always has one.
  if (isBoard) return projectRoot && createElement(BoardTab, { projectRoot });
  return createElement(ChatPanel, { sessionId, projectRoot });
}

// A recently opened chat kept mounted (`keptChats` in the store), shown in
// the primary tab while it's the open conversation and kept hidden, its
// stream still listening, after you switch away. See `TabContentHost`.
export function KeptChat({
  sessionId,
  projectRoot,
}: {
  sessionId: string;
  projectRoot: string | null;
}) {
  return createElement(ChatPanel, { sessionId, projectRoot });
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
   * chat's stream lives in `chat/chatStreams.ts`, held open by `keepAlive`
   * while the tab is hidden. */
  pauseWhenHidden?: true;
  /** Rendered beside a paused tab's content, outside its `<Activity>`, so it
   * stays live while the tab is hidden — a chat's `ChatStreamKeeper`, which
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
    render: () => createElement(PrimaryChatTab),
    mountMode: "keep-mounted-per-tab",
    pauseWhenHidden: true,
    keepAlive: () => createElement(ChatStreamKeeper, { active: true }),
    openableFromPicker: false,
    icon: MessageSquare,
  },
  // A project's board chat, beside its Board tab. Keep-mounted: a live chat.
  projectchat: {
    kind: "projectchat",
    render: (tab) => createElement(ProjectChatTab, { tab }),
    mountMode: "keep-mounted-per-tab",
    pauseWhenHidden: true,
    keepAlive: () => createElement(ChatStreamKeeper, { active: true }),
    openableFromPicker: false,
    icon: MessageSquare,
  },
  subagent: {
    kind: "subagent",
    render: (tab) =>
      tab.subSessionId
        ? createElement(SubAgentChatTab, { subSessionId: tab.subSessionId })
        : null,
    mountMode: "keep-mounted-per-tab",
    // Its thread is the store's (`subAgentThreads`), fed by its parent's
    // stream, so it needs no keeper of its own.
    pauseWhenHidden: true,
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
    label: "Sub agents",
    hint: "Watch running sub-agent tasks",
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
  // The chat's plan-mode proposal, with Approve / Reject while the agent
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
  // Keep-mounted: a live chat, like a sub-agent's. Each pick of its tile
  // opens a new one, for the chat on screen (`openPanelTab`).
  sidechat: {
    kind: "sidechat",
    render: (tab) => createElement(SideChatTab, { tab }),
    mountMode: "keep-mounted-per-tab",
    pauseWhenHidden: true,
    keepAlive: (tab) =>
      createElement(ChatStreamKeeper, { sessionId: tab.sideSessionId }),
    openableFromPicker: true,
    label: "Side chat",
    hint: "Ask a side question about this chat",
    icon: MessagesSquare,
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

// Tab titles are single-line; cap very long ones (file paths, sub-agent
// descriptions) so one tab can't take the whole strip.
const MAX_TITLE = 32;
export const clipTitle = (title: string) =>
  title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1)}…` : title;

/** Whether a title is long enough that `clipTitle` cuts it. */
export const isClippedTitle = (title: string) => title.length > MAX_TITLE;

/** The icon before a tab's title: its kind's, `fileIcon` for a file, or the
 * board's for the primary tab of a project's board view (`isBoard`). */
export function tabIcon(tab: WorkspaceTab, isBoard = false): LucideIcon {
  if (tab.kind === "file" && tab.path) return fileIcon(tab.path);
  if (tab.kind === "primary" && isBoard) return SquareKanban;
  return TAB_KINDS[tab.kind].icon;
}

/** Kinds shown as tiles in TabPicker, in registry-declaration order. */
export const PICKER_TAB_KINDS = Object.values(TAB_KINDS).filter(
  (def) => def.openableFromPicker,
) as (TabKindDef & { kind: PanelTabKind })[];

// The side-panel tools with a shortcut (⌃⇧F, T, S, A, D, C), in the tab
// chooser's order. The shortcut for a new side chat opens a new one each time.
export const PANEL_TOOL_SHORTCUTS: [ShortcutId, PanelTabKind][] = [
  ["openFiles", "filetree"],
  ["openTerminal", "terminal"],
  ["openSubAgents", "subagents"],
  ["openActions", "actions"],
  ["openDiff", "diff"],
  ["newSideChat", "sidechat"],
];
