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
import { useProjects } from "../data/projects";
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
  const projects = useProjects();
  const openThread = useAppStore((s) => s.openThread);
  const openProjectBoard = useAppStore((s) => s.openProjectBoard);
  const allThreads = useThreads();
  const boardSummaries = useBoardSummaries();
  const hasThread = useAppStore((s) => s.activeThreadId !== null);
  const sidePanelOpen = useAppStore((s) => s.sidePanelOpen);

  const items = useMemo(() => {
    const names = new Map(projects.map((p) => [p.id, p.name]));

    // Open threads, most recent first — the nav panel's list without its
    // board rows and Done group.
    const threads: CommandPaletteItem[] = allThreads
      .filter((c) => !c.isBoard && !c.isDone)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((c) => ({
        id: `thread:${c.id}`,
        label: threadLabel(c),
        group: "Threads",
        icon: MessagesSquare,
        hint: names.get(c.projectId ?? "") ?? "No project",
        searchText:
          c.taskNumber !== undefined
            ? taskSearchText({ number: c.taskNumber })
            : undefined,
        onSelect: () => void openThread(c.id),
      }));

    // A board only for a project in use — an open thread, a board (tasks on
    // it) or its board thread. Most recent activity (any thread in it)
    // first.
    const lastActivity = new Map<string, number>();
    const withBoard = new Set(boardSummaries.map((b) => b.projectId));
    const inUse = new Set<string>();
    for (const c of allThreads) {
      if (c.projectId === undefined) continue;
      lastActivity.set(
        c.projectId,
        Math.max(lastActivity.get(c.projectId) ?? 0, c.updatedAt),
      );
      if (c.isBoard || !c.isDone) inUse.add(c.projectId);
    }
    const boards: CommandPaletteItem[] = projects
      .filter((p) => inUse.has(p.id) || withBoard.has(p.id))
      .sort(
        (a, b) => (lastActivity.get(b.id) ?? 0) - (lastActivity.get(a.id) ?? 0),
      )
      .map(({ rootPath, name }) => ({
        id: `board:${rootPath}`,
        label: `${name} Board`,
        group: "Projects",
        icon: SquareKanban,
        hint: name,
        onSelect: () => void openProjectBoard(rootPath),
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
    projects,
    hasThread,
    sidePanelOpen,
    isNavPanelCollapsed,
    commands,
    openThread,
    openProjectBoard,
  ]);

  return <ThreadPalette isOpen={isOpen} onOpenChange={setOpen} items={items} />;
}
