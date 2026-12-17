import { useDroppable } from "@dnd-kit/core";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { TabArea } from "../../store";

// Drop-target ids for whole panels, shared with `TabDndProvider`.
export const AREA_PREFIX = "area:";
const areaDropId = (area: TabArea) => `${AREA_PREFIX}${area}`;
export const isAreaDropId = (id: string | number) =>
  String(id).startsWith(AREA_PREFIX);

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
