import { Card } from "@astryxdesign/core/Card";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import {
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useState } from "react";
import {
  type TabArea,
  tabTitle,
  useAppStore,
  type WorkspaceTab,
} from "../../store";
import { tabAreaOf } from "../../store/panelSlice";
import { useIsBoardView } from "../board/useIsBoardView";
import { clipTitle, tabIcon } from "./tabKinds";

const styles = stylex.create({
  // As big as the tab picked up (DragOverlay sizes itself to it), with no
  // overflow to scroll.
  ghost: {
    cursor: "grabbing",
    width: "100%",
    height: "100%",
    overflow: "hidden",
  },
});

// Drag-and-drop for the centre and side tab strips: reorder within a strip,
// or drag a tab into the other area (onto a tab to land beside it, or
// anywhere else in that panel to land at the end). Pointer-based (dnd-kit)
// rather than HTML5 drag and drop, which Tauri's native file-drop handling
// intercepts. The store does the actual moving (`moveTab`); a chat's
// Agent tab is pinned to the centre.

const AREA_PREFIX = "area:";
const areaDropId = (area: TabArea) => `${AREA_PREFIX}${area}`;
const isAreaDropId = (id: string | number) =>
  String(id).startsWith(AREA_PREFIX);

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
  // A small threshold, so a plain click still just selects/closes a tab.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  // Where a drop over `overId` lands: that tab's slot, or the end of a panel.
  function target(overId: string | number) {
    const s = useAppStore.getState();
    if (isAreaDropId(overId)) {
      const area = String(overId).slice(AREA_PREFIX.length) as TabArea;
      const tabs = area === "center" ? s.chatTabs : s.panelTabs;
      return { area, index: tabs.length, overTab: false };
    }
    const area = tabAreaOf(s, String(overId));
    if (!area) return null;
    const tabs = area === "center" ? s.chatTabs : s.panelTabs;
    return {
      area,
      index: tabs.findIndex((t) => t.id === overId),
      overTab: true,
    };
  }

  function onDragStart({ active }: DragStartEvent) {
    const s = useAppStore.getState();
    setDragging(
      [...s.chatTabs, ...s.panelTabs].find((t) => t.id === active.id) ?? null,
    );
  }

  // Crossing into the other area moves the tab there right away, so it
  // takes its place in that strip while still being dragged.
  function onDragOver({ active, over }: DragOverEvent) {
    if (!over) return;
    const from = tabAreaOf(useAppStore.getState(), String(active.id));
    const to = target(over.id);
    if (!from || !to || to.area === from) return;
    moveTab(String(active.id), to.area, to.index);
  }

  // Within one area, the drop reorders.
  function onDragEnd({ active, over }: DragEndEvent) {
    setDragging(null);
    if (!over || over.id === active.id) return;
    const from = tabAreaOf(useAppStore.getState(), String(active.id));
    const to = target(over.id);
    if (!to?.overTab || to.area !== from) return;
    moveTab(String(active.id), to.area, to.index);
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => setDragging(null)}
    >
      {children}
      <DragOverlay dropAnimation={null}>
        {dragging && (
          // The tab's own contents (its icon and title, at the strip's
          // size), lifted onto a floating layer with an elevation. Not a
          // real one-tab TabList: the overlay takes the dragged tab's exact
          // box, which a TabList's own padding overflows, so it would show a
          // scroll arrow and cut the title.
          <Card padding={0} elevation="med" xstyle={styles.ghost}>
            <HStack gap={1.5} paddingInline={2} vAlign="center" height="100%">
              <Icon
                icon={tabIcon(dragging, isBoard)}
                size="sm"
                color="secondary"
              />
              <Text type="label" size="xsm" maxLines={1}>
                {clipTitle(tabTitle(dragging, isBoard))}
              </Text>
            </HStack>
          </Card>
        )}
      </DragOverlay>
    </DndContext>
  );
}

/** Makes a whole panel a drop target for tabs dragged in from the other. */
export function useTabDropArea(area: TabArea) {
  return useDroppable({ id: areaDropId(area) }).setNodeRef;
}

// Makes a tab draggable within its strip and into the other area. Spread the
// result straight onto the `Tab` (it forwards its ref, style and pointer
// handlers to its button), so no wrapper sits between the TabList and its
// tabs. Only the pointer listener: the strip's own arrow-key handling stays
// the keyboard path, and the tab keeps TabList's roving tab stop.
export function useSortableTab(id: string) {
  const { setNodeRef, listeners, transform, transition, isDragging } =
    useSortable({ id });
  return {
    ref: setNodeRef,
    // dnd-kit positions the tab while it's dragged; there's no token for a
    // live pointer offset.
    style: { transform: CSS.Translate.toString(transform), transition },
    ...listeners,
    isDragging,
  };
}
