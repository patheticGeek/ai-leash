// The command palette over the sample project, and the shortcuts, which work
// wherever focus is.

import { taskSearchText, threadLabel } from "@ai-leash/core/text";
import { type CommandPaletteItem, ThreadPalette } from "@ai-leash/ui/palette";
import { useNavPanelCollapse } from "@ai-leash/ui/shell";
import {
  Bot,
  FileDiff,
  MessagesSquare,
  SquareKanban,
  SquarePen,
  Zap,
} from "lucide-react";
import { useEffect, useEffectEvent } from "react";
import {
  LOOSE_THREADS,
  PROJECT,
  PROJECT_THREAD,
  THREADS,
  threadById,
} from "./project";
import { SHORTCUTS, type ShortcutId, shortcutOf } from "./shortcuts";
import type { Demo } from "./useDemo";

export function Palette({
  demo,
  isFramed,
  isSidePanelOpen,
  onSidePanelOpenChange,
}: {
  demo: Demo;
  // In another page, whose Tab order runs through this one.
  isFramed: boolean;
  isSidePanelOpen: boolean;
  onSidePanelOpenChange: (isOpen: boolean) => void;
}) {
  const { shown, visitor, change, say, openThread } = demo;
  const nav = useNavPanelCollapse();
  const isOpen = visitor.isPaletteOpen ?? shown.palette !== null;

  const run: Record<ShortcutId, () => void> = {
    palette: () => change({ isPaletteOpen: !isOpen }),
    navPanel: () => nav.onCollapsedChange(!nav.isCollapsed),
    sidePanel: () => onSidePanelOpenChange(!isSidePanelOpen),
  };
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    // The palette keeps Tab to itself, which is right in the app. In a frame
    // it would hold on to a visitor who is only tabbing past, and the script
    // may have opened it, not them.
    if (isFramed && isOpen && event.key === "Tab") {
      change({ isPaletteOpen: false });
      return;
    }
    const id = shortcutOf(event);
    if (!id) return;
    event.preventDefault();
    run[id]();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);

  const showTab = (sideTab: string) => () => {
    onSidePanelOpenChange(true);
    change({ sideTab });
  };
  const command = (
    id: string,
    label: string,
    icon: CommandPaletteItem["icon"],
    onSelect: () => void,
    keys?: string,
  ): CommandPaletteItem => ({
    id: `command:${id}`,
    label,
    group: "Commands",
    icon,
    keys,
    onSelect,
  });
  const items: CommandPaletteItem[] = [
    {
      id: "board",
      label: `${PROJECT} Board`,
      group: "Projects",
      icon: SquareKanban,
      hint: PROJECT,
      onSelect: () => openThread(PROJECT_THREAD),
    },
    ...[...THREADS, ...LOOSE_THREADS].map((t) => ({
      id: `thread:${t.id}`,
      label: threadLabel(t),
      group: "Threads",
      icon: MessagesSquare,
      hint: t.projectId ? PROJECT : "No project",
      searchText: t.taskNumber
        ? taskSearchText({ number: t.taskNumber })
        : undefined,
      onSelect: () => openThread(t.id),
    })),
    command("new", "New thread", SquarePen, () =>
      say("The app starts a new thread."),
    ),
    command(
      "nav-panel",
      "Toggle nav panel",
      nav.isCollapsed ? "chevronRight" : "chevronLeft",
      run.navPanel,
      SHORTCUTS.navPanel,
    ),
    command(
      "side-panel",
      "Toggle side panel",
      isSidePanelOpen ? "chevronRight" : "chevronLeft",
      run.sidePanel,
      SHORTCUTS.sidePanel,
    ),
    // A board has no diff or sub-agents of its own.
    ...(threadById(demo.thread.meta.id)
      ? [
          command("diff", "Open Diff", FileDiff, showTab("diff")),
          command("agents", "Open Sub-agents", Bot, showTab("sub-agents")),
        ]
      : []),
    command("actions", "Open Actions", Zap, showTab("actions")),
  ];

  return (
    <ThreadPalette
      isOpen={isOpen}
      onOpenChange={(isPaletteOpen) => change({ isPaletteOpen })}
      items={items}
      // The script types until the visitor does.
      query={demo.isHeld ? undefined : shown.palette?.query}
    />
  );
}
