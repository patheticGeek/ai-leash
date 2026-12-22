import {
  CommandPalette,
  CommandPaletteInput,
} from "@astryxdesign/core/CommandPalette";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon, type IconName, type IconType } from "@astryxdesign/core/Icon";
import { Kbd } from "@astryxdesign/core/Kbd";
import { Text } from "@astryxdesign/core/Text";
import type {
  SearchableItem,
  SearchSource,
} from "@astryxdesign/core/Typeahead";
import * as stylex from "@stylexjs/stylex";
import {
  MessageSquareText,
  MessagesSquare,
  SettingsIcon,
  SquareKanban,
  SquarePen,
} from "lucide-react";
import { useMemo } from "react";
import { useBoardSummaries } from "../data/board";
import { threadLabel, useThreads } from "../data/threads";
import { PANEL_TOOL_SHORTCUTS, TAB_KINDS } from "../features/tabs/tabKinds";
import { fuzzyFilter } from "../lib/fuzzyMatch";
import { kbdKeys, SHORTCUTS, type ShortcutId } from "../lib/shortcuts";
import { taskSearchText } from "../lib/taskLabel";
import { type PanelTabKind, useAppStore } from "../store";

const styles = stylex.create({
  // The label takes the row and truncates; the project and key badges keep
  // their size at the end.
  label: { flex: 1, minWidth: 0 },
  end: { flexShrink: 0 },
});

interface PaletteData {
  group: "Threads" | "Projects" | "Commands";
  // A lucide icon, or a registry name for a command whose button uses one.
  icon: IconType | IconName;
  // The project, on a thread row.
  hint?: string;
  // A task thread's `#number`, for search.
  taskNumber?: number;
  // A command's shortcut, as the registry spells it (`kbdKeys` draws it).
  keys?: string;
  run: () => void;
}

type PaletteItem = SearchableItem<PaletteData>;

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

// The groups, in the order they show.
const GROUPS: PaletteData["group"][] = ["Projects", "Threads", "Commands"];

// The Ctrl+K palette: jump to a project board or any open thread, or run a
// command. Astryx's `CommandPalette` owns the arrow keys, Enter and Escape;
// this builds its list, grouped by `auxiliaryData.group`, and filters it
// itself (`fuzzyFilter`: fzf's ranking, case- and separator-blind, every
// word somewhere in the title, project, `#task` or group, best matches first
// within a group).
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
    const threads: PaletteItem[] = allThreads
      .filter((c) => c.role !== "project" && !c.done)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((c) => ({
        id: `thread:${c.id}`,
        label: threadLabel(c),
        auxiliaryData: {
          group: "Threads",
          icon: MessagesSquare,
          hint: c.projectRoot ? projectName(c.projectRoot) : "No project",
          taskNumber: c.taskNumber ?? undefined,
          run: () => void openThread(c.id),
        },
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
    const boards: PaletteItem[] = roots
      .filter((root) => inUse.has(root))
      .sort((a, b) => (lastActivity.get(b) ?? 0) - (lastActivity.get(a) ?? 0))
      .map((root) => ({
        id: `board:${root}`,
        label: `${projectName(root)} Board`,
        auxiliaryData: {
          group: "Projects",
          icon: SquareKanban,
          hint: projectName(root),
          run: () => void openProjectBoard(root),
        },
      }));

    const command = (
      id: ShortcutId,
      icon: IconType | IconName,
      run: () => void,
    ): PaletteItem => ({
      id: `command:${id}`,
      label: SHORTCUTS[id].label,
      auxiliaryData: { group: "Commands", icon, keys: SHORTCUTS[id].keys, run },
    });
    const cmds: PaletteItem[] = [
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

  const searchSource = useMemo<SearchSource<PaletteItem>>(
    () => ({
      bootstrap: () => items,
      // Ranked within each group; the groups keep their order.
      search: (query) =>
        GROUPS.flatMap((group) =>
          fuzzyFilter(
            query,
            items.filter((i) => i.auxiliaryData?.group === group),
            (i) => {
              const data = i.auxiliaryData;
              return [
                i.label,
                data?.hint ?? "",
                data?.taskNumber != null ? taskSearchText(data.taskNumber) : "",
                group,
              ];
            },
          ),
        ),
    }),
    [items],
  );

  return (
    <CommandPalette
      isOpen={isOpen}
      onOpenChange={setOpen}
      label="Command palette"
      width="36rem"
      searchSource={searchSource}
      // The palette closes itself after a choice; this runs it.
      onValueChange={(id) => {
        items.find((i) => i.id === id)?.auxiliaryData?.run();
      }}
      input={
        <CommandPaletteInput placeholder="Jump to a thread, board or command…" />
      }
      emptySearchText="No matches."
      renderItem={(item) => {
        const data = item.auxiliaryData;
        return (
          <HStack gap={2} align="center" width="100%">
            {data && <Icon icon={data.icon} size="sm" color="secondary" />}
            <Text maxLines={1} xstyle={styles.label}>
              {item.label}
            </Text>
            {data?.hint && (
              <Text
                type="supporting"
                size="xsm"
                color="secondary"
                maxLines={1}
                xstyle={styles.end}
              >
                {data.hint}
              </Text>
            )}
            {data?.keys && (
              <Kbd keys={kbdKeys(data.keys)} xstyle={styles.end} />
            )}
          </HStack>
        );
      }}
    />
  );
}
