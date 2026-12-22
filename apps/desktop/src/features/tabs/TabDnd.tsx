import { TabDragPreview } from "@ai-leash/ui/panels";
import {
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { type ReactNode, useState } from "react";
import {
  dragPointer,
  endThreadDrag,
  moveThreadDrag,
  startThreadDrag,
} from "../../lib/threadDrop";
import { type TabArea, useAppStore, type WorkspaceTab } from "../../store";
import { tabAreaOf } from "../../store/panelSlice";
import { useIsBoardView } from "../board/useIsBoardView";
import { tabIcon } from "./tabKinds";
import { tabThreadId } from "./tabThread";
import { AREA_PREFIX, isAreaDropId } from "./useTabDnd";
import { useTabTitle } from "./useTabTitle";

// Drag-and-drop for the centre and side tab strips: reorder within a strip,
// or drag a tab into the other area (onto a tab to land beside it, or
// anywhere else in that panel to land at the end). Pointer-based (dnd-kit)
// rather than HTML5 drag and drop, which Tauri's native file-drop handling
// intercepts. The store does the actual moving (`moveTab`); a thread's
// Agent tab is pinned to the centre.
//
// A thread tab (the Agent tab, Project thread, a side thread, a sub-agent) can
// also be dropped on any thread's composer to mention it (`@thread:<handle>`,
// `lib/threadDrop.ts`), which then doesn't move the tab. The composer isn't a
// dnd-kit droppable: the pointer is checked against the mounted composers on
// every move, so the hint shows and the drop lands wherever a composer is,
// without collision detection having to rank it against tabs and panels.
// For that, a thread tab dragged into the other area moves there on drop
// rather than as soon as it crosses over: moving it right away would make it
// the area's selected tab, putting its own thread (and composer) under the
// pointer in place of the one it's being dragged to.

// Tabs win over the panel they sit in; a panel catches drops anywhere else
// in it.
const collisionDetection: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  const tab = hits.find((c) => !isAreaDropId(c.id));
  return tab ? [tab] : hits.slice(0, 1);
};

export function TabDndProvider({ children }: { children: ReactNode }) {
  const moveTab = useAppStore((s) => s.moveTab);
  const isBoard = useIsBoardView();
  const [dragging, setDragging] = useState<WorkspaceTab | null>(null);
  // The thread the dragged tab shows, if it's a thread tab.
  const [draggedThread, setDraggedThread] = useState<string | null>(null);
  // A small threshold, so a plain click still just selects/closes a tab.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  // Where a drop over `overId` lands: that tab's slot, or the end of a panel.
  function target(overId: string | number) {
    const s = useAppStore.getState();
    if (isAreaDropId(overId)) {
      const area = String(overId).slice(AREA_PREFIX.length) as TabArea;
      const tabs = area === "center" ? s.threadTabs : s.panelTabs;
      return { area, index: tabs.length, overTab: false };
    }
    const area = tabAreaOf(s, String(overId));
    if (!area) return null;
    const tabs = area === "center" ? s.threadTabs : s.panelTabs;
    return {
      area,
      index: tabs.findIndex((t) => t.id === overId),
      overTab: true,
    };
  }

  function onDragStart({ active }: DragStartEvent) {
    const s = useAppStore.getState();
    const tab =
      [...s.threadTabs, ...s.panelTabs].find((t) => t.id === active.id) ?? null;
    setDragging(tab);
    const thread = tab && tabThreadId(tab, s.activeThreadId, isBoard);
    setDraggedThread(thread || null);
    if (thread) startThreadDrag(thread);
  }

  // A thread tab over a composer shows its drop hint there.
  function onDragMove(e: DragMoveEvent) {
    if (!draggedThread) return;
    const p = dragPointer(e);
    if (p) moveThreadDrag(p.x, p.y);
  }

  // Crossing into the other area moves the tab there right away, so it
  // takes its place in that strip while still being dragged. Not a thread
  // tab: that moves on drop (see above).
  function onDragOver({ active, over }: DragOverEvent) {
    if (!over || draggedThread) return;
    const from = tabAreaOf(useAppStore.getState(), String(active.id));
    const to = target(over.id);
    if (!from || !to || to.area === from) return;
    moveTab(String(active.id), to.area, to.index);
  }

  // Within one area, the drop reorders. A thread tab dropped on a composer
  // is mentioned there instead; dropped in the other area, it moves there.
  function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    setDragging(null);
    setDraggedThread(null);
    if (draggedThread) {
      const p = dragPointer(e);
      if (endThreadDrag(p?.x, p?.y)) return;
    }
    if (!over || over.id === active.id) return;
    const from = tabAreaOf(useAppStore.getState(), String(active.id));
    const to = target(over.id);
    if (!to || (to.area === from && !to.overTab)) return;
    if (to.area !== from && !draggedThread) return;
    moveTab(String(active.id), to.area, to.index);
  }

  function onDragCancel() {
    setDragging(null);
    setDraggedThread(null);
    endThreadDrag();
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={onDragStart}
      onDragMove={onDragMove}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={onDragCancel}
    >
      {children}
      <DragOverlay dropAnimation={null}>
        {dragging && <DragPreview tab={dragging} isBoard={isBoard} />}
      </DragOverlay>
    </DndContext>
  );
}

// The dragged tab, named as its tab is (`useTabTitle`).
function DragPreview({
  tab,
  isBoard,
}: {
  tab: WorkspaceTab;
  isBoard: boolean;
}) {
  return (
    <TabDragPreview
      title={useTabTitle(tab, isBoard)}
      icon={tabIcon(tab, isBoard)}
    />
  );
}
