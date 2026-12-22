import { taskSearchText, threadLabel } from "@ai-leash/core/text";
import { type CommandPaletteItem, ThreadPalette } from "@ai-leash/ui/palette";
import {
  MessageSquareText,
  MessagesSquare,
  SettingsIcon,
  SquareKanban,
  SquarePen,
} from "lucide-react";
import { useMemo } from "react";
import { useBoardSummaries } from "../data/board";
import { useThreads } from "../data/threads";
import { PANEL_TOOL_SHORTCUTS, TAB_KINDS } from "../features/tabs/tabKinds";
import { kbdKeys, SHORTCUTS, type ShortcutId } from "../lib/shortcuts";
import { type PanelTabKind, useAppStore } from "../store";

export interface PaletteCommands {
  newThread: () => void;
  toggleNavPanel: () => void;
  toggleSidePanel: () => void;
  settings: () => void;
  openTool: (kind: PanelTabKind) => void;
  focusComposer: () => void;
}

const basename = (path: string) =>
  path.split(/[\\/]/).filter(Boolean).pop() ?? path;

// The Ctrl+K palette's list: a project board or any open thread to jump to, or
// a command to run, shown in `ThreadPalette`, which filters it.
export default function AppCommandPalette({
  commands,
  isNavPanelCollapsed,
}: {
  commands: PaletteCommands;
  /** Picks the nav panel command's chevron, like its collapse button's. */
  isNavPanelCollapsed: boolean;
}) {
  const isOpen = useAppStore((s) => s.commandPaletteOpen);
  const setOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const recentProjects = useAppStore((s) => s.recentProjects);
  const openThread = useAppStore((s) => s.openThread);
  const openProjectBoard = useAppStore((s) => s.openProjectBoard);
  const allThreads = useThreads();
  const boardSummaries = useBoardSummaries();
  const hasThread = useAppStore((s) => s.activeThreadId !== null);
  const sidePanelOpen = useAppStore((s) => s.sidePanelOpen);

  const items = useMemo(() => {
    const projectName = (root: string) =>
      recentProjects.find((p) => p.path === root)?.name ?? basename(root);

    // Open threads, most recent first — the nav panel's list without its
    // board rows and Done group.
    const threads: CommandPaletteItem[] = allThreads
      .filter((c) => c.role !== "project" && !c.done)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((c) => ({
        id: `thread:${c.id}`,
        label: threadLabel(c),
        group: "Threads",
        icon: MessagesSquare,
        hint: c.projectRoot ? projectName(c.projectRoot) : "No project",
        searchText:
          c.taskNumber != null ? taskSearchText(c.taskNumber) : undefined,
        onSelect: () => void openThread(c.id),
      }));

    // A board only for a project in use — an open thread, a board (tasks on
    // it) or its board thread. Most recent activity (any thread in it)
    // first.
    const lastActivity = new Map<string, number>();
    const inUse = new Set<string>(boardSummaries.map((b) => b.projectRoot));
    for (const c of allThreads) {
      if (c.projectRoot === null) continue;
      lastActivity.set(
        c.projectRoot,
        Math.max(lastActivity.get(c.projectRoot) ?? 0, c.updatedAt),
      );
      if (c.role === "project" || !c.done) inUse.add(c.projectRoot);
    }
    // Known projects, then any a thread still points at that was
    // forgotten from the list (as the nav panel does).
    const roots = [
      ...recentProjects.map((p) => p.path),
      ...[...inUse].filter(
        (root) => !recentProjects.some((p) => p.path === root),
      ),
    ];
    const boards: CommandPaletteItem[] = roots
      .filter((root) => inUse.has(root))
      .sort((a, b) => (lastActivity.get(b) ?? 0) - (lastActivity.get(a) ?? 0))
      .map((root) => ({
        id: `board:${root}`,
        label: `${projectName(root)} Board`,
        group: "Projects",
        icon: SquareKanban,
        hint: projectName(root),
        onSelect: () => void openProjectBoard(root),
      }));

    const command = (
      id: ShortcutId,
      icon: CommandPaletteItem["icon"],
      run: () => void,
    ): CommandPaletteItem => ({
      id: `command:${id}`,
      label: SHORTCUTS[id].label,
      group: "Commands",
      icon,
      keys: kbdKeys(SHORTCUTS[id].keys),
      onSelect: run,
    });
    const cmds: CommandPaletteItem[] = [
      command("newThread", SquarePen, commands.newThread),
      command("focusComposer", MessageSquareText, commands.focusComposer),
      // The nav panel's collapse chevron: left while open, right once
      // collapsed (mirroring the side panel's below).
      command(
        "toggleNavPanel",
        isNavPanelCollapsed ? "chevronRight" : "chevronLeft",
        commands.toggleNavPanel,
      ),
      // The panel toggle's own chevron (`CentreBandEnd`): it points at the
      // edge the panel folds into while open, back out once closed.
      command(
        "toggleSidePanel",
        sidePanelOpen ? "chevronRight" : "chevronLeft",
        commands.toggleSidePanel,
      ),
      ...PANEL_TOOL_SHORTCUTS.filter(
        // A still-unsent new thread has nothing to ask a side question about.
        ([, kind]) => kind !== "sidethread" || hasThread,
      ).map(([id, kind]) =>
        command(id, TAB_KINDS[kind].icon, () => commands.openTool(kind)),
      ),
      command("settings", SettingsIcon, commands.settings),
    ];

    return [...boards, ...threads, ...cmds];
  }, [
    allThreads,
    boardSummaries,
    recentProjects,
    hasThread,
    sidePanelOpen,
    isNavPanelCollapsed,
    commands,
    openThread,
    openProjectBoard,
  ]);

  return <ThreadPalette isOpen={isOpen} onOpenChange={setOpen} items={items} />;
}
