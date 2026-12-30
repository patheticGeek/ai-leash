// Dragging a card, apart from the views: the drop targets' ids and data,
// where a drop lands, and the keyboard's own drag (Space lifts a card, the
// arrows move it, Space or Enter drops it, Esc puts it back).

import {
  type BoardColumn,
  columnTasks,
  STATUS_LABELS,
} from "@ai-leash/core/board";
import type { BoardTask, TaskStatus } from "@ai-leash/core/types";
import {
  type Announcements,
  type CollisionDetection,
  closestCorners,
  type DataRef,
  type KeyboardCoordinateGetter,
  pointerWithin,
} from "@dnd-kit/core";

// A lane's cell of a column as a drop target; `cardIds` are the cards it
// shows, top to bottom (none for the collapsed Done strip).
export interface DropCell {
  id: string;
  lane: string;
  cardIds: readonly string[];
}

// What a draggable card and a droppable cell carry in dnd-kit's `data`.
export interface DropData {
  type: "column" | "task";
  lane: string;
  status: TaskStatus;
  // A card's name, for the announcements.
  label?: string;
}

export const columnDropId = (lane: string, status: BoardColumn) =>
  `column:${lane}:${status}`;

export function dropData(entry: { data: DataRef } | null | undefined) {
  return entry?.data.current as DropData | undefined;
}

// Which card a drop puts `task` before (null: the column's end), given the
// target cell's cards; undefined when it's already right there. `overId` is
// the card under it, null for the cell itself.
export function dropBefore(
  column: readonly BoardTask[],
  taskId: string,
  overId: string | null,
): string | null | undefined {
  if (overId === taskId) return undefined;
  const from = column.findIndex((t) => t.id === taskId);
  let beforeId = overId;
  if (overId !== null) {
    const over = column.findIndex((t) => t.id === overId);
    // Dragging down within the same column lands after the hovered card, as
    // the sortable preview shows it.
    if (from !== -1 && from < over) beforeId = column[over + 1]?.id ?? null;
  }
  const isUnmoved = from !== -1 && (column[from + 1]?.id ?? null) === beforeId;
  return isUnmoved ? undefined : beforeId;
}

// The card after `task` in its column, which keeps it in its place.
export function nextInColumn(
  tasks: readonly BoardTask[],
  { id, status }: BoardTask,
): string | null {
  const column = columnTasks(tasks, status);
  return column[column.findIndex((t) => t.id === id) + 1]?.id ?? null;
}

type ArrowKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

// The drop target one arrow key away from `overId` (a card's or a cell's
// id) while `activeId` is lifted, or null at the board's edge. ↑↓ go through
// the cell's cards, then its end, then the same column of the next lane; ←→
// go to the next column of the lane, empty and collapsed ones included.
export function nextDropTarget(
  cells: readonly DropCell[],
  activeId: string,
  overId: string,
  key: ArrowKey,
): string | null {
  const cell = cells.find((c) => c.id === overId || c.cardIds.includes(overId));
  if (!cell) return null;
  const isHome = cell.cardIds.includes(activeId);
  const index =
    cell.id === overId ? cell.cardIds.length : cell.cardIds.indexOf(overId);
  const lane = cells.filter((c) => c.lane === cell.lane);
  const x = lane.indexOf(cell);
  // The last place in a cell: after its cards, which for the card's own
  // column is its last card's place.
  const endOf = (c: DropCell) =>
    c.cardIds.includes(activeId)
      ? (c.cardIds[c.cardIds.length - 1] ?? c.id)
      : c.id;

  if (key === "ArrowLeft" || key === "ArrowRight") {
    const next = lane[x + (key === "ArrowRight" ? 1 : -1)];
    return next ? (next.cardIds[index] ?? endOf(next)) : null;
  }
  const lanes = [...new Set(cells.map((c) => c.lane))];
  const laneAway = (step: 1 | -1) => {
    const name = lanes[lanes.indexOf(cell.lane) + step];
    return name === undefined
      ? undefined
      : cells.filter((c) => c.lane === name)[x];
  };
  if (key === "ArrowDown") {
    const below = cell.cardIds[index + 1];
    if (below !== undefined) return below;
    if (!isHome && index < cell.cardIds.length) return cell.id;
    const next = laneAway(1);
    return next ? (next.cardIds[0] ?? next.id) : null;
  }
  const above = cell.cardIds[index - 1];
  if (above !== undefined) return above;
  const next = laneAway(-1);
  return next ? endOf(next) : null;
}

const isArrowKey = (code: string): code is ArrowKey =>
  /^Arrow(Up|Down|Left|Right)$/.test(code);

// The keyboard's drag for one board. dnd-kit moves the card by coordinates
// and finds what's under it by geometry, which can miss: a tall empty
// column's corners are further away than the next column's cards. So the
// target is picked by the board's own order (`nextDropTarget`), and
// collision detection returns exactly that while a keyboard drag runs.
//
// While the cards are sorted, a column is one target as a whole: a card can't
// be put in a place of its own there.
export function createKeyboardDrag() {
  let cells: readonly DropCell[] = [];
  let isSorted = false;
  // The target the lifted card is at; null when the keyboard isn't dragging.
  let overId: string | null = null;

  const coordinateGetter: KeyboardCoordinateGetter = (
    event,
    { active, context },
  ) => {
    if (overId === null || !isArrowKey(event.code)) return undefined;
    const next = nextDropTarget(
      isSorted ? cells.map((cell) => ({ ...cell, cardIds: [] })) : cells,
      String(active),
      overId,
      event.code,
    );
    // Handled even at the edge, so the arrow doesn't scroll the board.
    event.preventDefault();
    const rect = next === null ? null : context.droppableRects.get(next);
    if (next === null || !rect) return undefined;
    overId = next;
    return { x: rect.left, y: rect.top };
  };

  const collisionDetection: CollisionDetection = (args) => {
    const container =
      overId === null
        ? undefined
        : args.droppableContainers.find((c) => c.id === overId);
    if (container) {
      return [{ id: container.id, data: { droppableContainer: container } }];
    }
    if (!isSorted) return closestCorners(args);
    const columns = {
      ...args,
      droppableContainers: args.droppableContainers.filter(
        (c) => dropData(c)?.type === "column",
      ),
    };
    const under = pointerWithin(columns);
    return under.length > 0 ? under : closestCorners(columns);
  };

  return {
    coordinateGetter,
    collisionDetection,
    setCells: (next: readonly DropCell[], isNextSorted = false) => {
      cells = next;
      isSorted = isNextSorted;
    },
    start: (activeId: string) => {
      const home = cells.find((c) => c.cardIds.includes(activeId));
      overId = isSorted && home ? home.id : activeId;
    },
    stop: () => {
      overId = null;
    },
  };
}

// What a screen reader hears during a drag, in the board's words rather than
// dnd-kit's defaults, which name cards by id.
const nameOf = (entry: { data: DataRef } | null) =>
  dropData(entry)?.label ?? "The task";

function placeOf(over: { data: DataRef } | null): string {
  const data = dropData(over);
  if (!data) return "";
  const column = STATUS_LABELS[data.status];
  return data.type === "task" ? `${column}, at ${data.label}` : column;
}

export const dragAnnouncements: Announcements = {
  onDragStart: ({ active }) =>
    `${nameOf(active)} lifted. Arrow keys move it, Space drops it, Escape puts it back.`,
  onDragOver: ({ over }) => placeOf(over) || "Not over a column",
  onDragEnd: ({ active, over }) =>
    over
      ? `${nameOf(active)} dropped in ${placeOf(over)}.`
      : `${nameOf(active)} put back.`,
  onDragCancel: ({ active }) => `${nameOf(active)} put back.`,
};
