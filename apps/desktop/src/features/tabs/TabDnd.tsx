import { TabDragPreview, tabSlotAt } from "@ai-leash/ui/panels";
import {
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  DragOverlay,
  type DragStartEvent,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { type ReactNode, useState } from "react";
import {
  type DropMention,
  dragPointer,
  endMentionDrag,
  moveMentionDrag,
  startMentionDrag,
} from "../../lib/threadDrop";
import { useActiveCheckout } from "../../lib/useActiveCheckout";
import { type TabArea, useAppStore, type WorkspaceTab } from "../../store";
import { canLeaveCentre, tabAreaOf, tabTitle } from "../../store/panelSlice";
import { useIsBoardView } from "../board/useIsBoardView";
import { tabIcon } from "./tabKinds";
import { tabMention } from "./tabThread";
import {
  AREA_PREFIX,
  isAreaDropId,
  type TabDropPreview,
  TabDropPreviewContext,
} from "./useTabDnd";
import { useTabTitle } from "./useTabTitle";

// Drag-and-drop for the centre and side tab strips: reorder within a strip,
// or drag a tab into the other area (onto a tab to land beside it, or
// anywhere else in that panel to land at the end). Pointer-based (dnd-kit)
// rather than HTML5 drag and drop, which Tauri's native file-drop handling
// intercepts. The store does the actual moving (`moveTab`); a thread's
// Agent tab is pinned to the centre.
//
// A thread tab (the Agent tab, Project thread, a side thread, a sub-agent), a
// file, terminal or Browser tab (an Action's or background terminal's output
// too) can also be dropped on any thread's composer to mention what it shows
// (`tabMention`, `lib/threadDrop.ts`), which then doesn't move the tab. The
// composer isn't a dnd-kit droppable: the pointer is checked against the
// mounted composers on every move, so the hint shows and the drop lands
// wherever a composer is, without collision detection having to rank it against
// tabs and panels.
// Every tab dragged into the other area moves there on drop rather than as
// soon as it crosses over: moving it right away would make it the area's
// selected tab, changing what's under the pointer (the composer it's being
// dragged to, say). Until then, a placeholder in that area's strip shows where
// it will land, unless the pointer is over a composer.

// So a pointer move that changes nothing doesn't render.
function isSameSlot(a: TabDropPreview | null, b: TabDropPreview | null) {
  if (!a || !b) return a === b;
  return a.area === b.area && a.index === b.index;
}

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
  const checkoutPath = useActiveCheckout()?.path ?? null;
  const [dragging, setDragging] = useState<WorkspaceTab | null>(null);
  // What the dragged tab mentions on a composer, if it can be dropped on one.
  const [dragged, setDragged] = useState<DropMention | null>(null);
  const [preview, setPreview] = useState<TabDropPreview | null>(null);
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
    const mention = tab
      ? tabMention(
          tab,
          tabTitle(tab, isBoard),
          s.activeThreadId,
          isBoard,
          checkoutPath,
        )
      : null;
    setDragged(mention);
    if (mention) startMentionDrag(mention);
  }

  // Where the dragged tab would land in the other area's strip, if a drop at
  // `p` would move it there.
  function previewAt(
    { active, over }: DragMoveEvent,
    p: { x: number; y: number },
  ): TabDropPreview | null {
    const s = useAppStore.getState();
    const id = String(active.id);
    const to = over && target(over.id);
    if (!dragging || !to || to.area === tabAreaOf(s, id)) return null;
    if (to.area !== "center" && !canLeaveCentre(s, id)) return null;
    return {
      tab: dragging,
      area: to.area,
      index: tabSlotAt(to.area, p.x, p.y),
    };
  }

  // A tab over a composer shows the drop hint there, and elsewhere in the other
  // area, its placeholder in that strip.
  // Any tab: over the other area, only its placeholder there, so that area
  // keeps showing what it showed; it moves on drop.
  function onDragMove(e: DragMoveEvent) {
    const p = dragPointer(e);
    if (!p) return;
    const next = dragged && moveMentionDrag(p.x, p.y) ? null : previewAt(e, p);
    setPreview((last) => (isSameSlot(last, next) ? last : next));
  }

  function stopDrag() {
    setDragging(null);
    setDragged(null);
    setPreview(null);
  }

  // Within one area, the drop reorders. A tab dropped on a composer is
  // mentioned there instead; dropped in the other area, it moves there, to
  // where its placeholder was.
  function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    stopDrag();
    const p = dragPointer(e);
    if (dragged && endMentionDrag(p?.x, p?.y)) return;
    if (!over || over.id === active.id) return;
    const from = tabAreaOf(useAppStore.getState(), String(active.id));
    const to = target(over.id);
    if (!to || (to.area === from && !to.overTab)) return;
    const index =
      to.area !== from && p ? tabSlotAt(to.area, p.x, p.y) : to.index;
    moveTab(String(active.id), to.area, index);
  }

  function onDragCancel() {
    stopDrag();
    endMentionDrag();
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={onDragStart}
      onDragMove={onDragMove}
      onDragEnd={onDragEnd}
      onDragCancel={onDragCancel}
    >
      <TabDropPreviewContext value={preview}>{children}</TabDropPreviewContext>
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
