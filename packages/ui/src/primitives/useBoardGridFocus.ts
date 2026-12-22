// The board's keyboard: the whole board is one tab stop, ↑↓ move within a
// column, ←→ hop to the next column that has cards (landing on the nearest
// row: the same index, or its last card), Home/End go to the column's ends,
// typing jumps to a card by title, Enter opens it and Shift+F10 / the Menu
// key opens its menu. See docs/design-guide.md, "Lists and keyboard".
//
// Astryx's `useGridFocus` assumes a full grid (a fixed `columns` count, cells
// in row order), and a board's columns are ragged, so this is `useRowList`
// (Astryx `useListFocus` + `useTypeahead`) over every card, with the column
// moves on top. Each column is a `listbox` and each card an `option`: a ragged
// board isn't an ARIA grid (no rows of aligned cells), and a listbox per
// column announces the column's name as focus enters it. The board itself is
// a `group`.
//
// Epic swimlanes: give each lane's cells a `lane`; ↑ at the top of a cell
// (↓ at its bottom) carries on into the same column of the lane above
// (below), and ←→ stay in the lane.
//
// Space is left alone, for dnd-kit's keyboard sensor (Space lifts a card);
// pass `isDisabled` while it drags so the arrows move the card, not focus.

import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  type RowListHandle,
  type RowProps,
  type UseRowListReturn,
  useRowList,
} from "./useRowList";

export interface BoardGridColumn {
  id: string;
  // The column's name ("In progress"), its listbox's accessible name.
  label: string;
  // Its cards, top to bottom.
  cardIds: readonly string[];
  // The swimlane this cell is in (cells of one lane, in column order).
  lane?: string;
}

export interface UseBoardGridFocusOptions {
  columns: readonly BoardGridColumn[];
  // The card Tab enters at (else the last-focused, else the first).
  selectedId?: string | null;
  // Enter or a click.
  onActivate?: (cardId: string) => void;
  // While a card is being dragged by keyboard.
  isDisabled?: boolean;
}

export interface BoardColumnProps {
  role: "listbox";
  "aria-label": string;
  "aria-orientation": "vertical";
  "data-board-column": string;
}

export interface UseBoardGridFocusReturn extends RowListHandle {
  // Spread onto the board's container.
  boardProps: UseRowListReturn["listProps"] & {
    "aria-roledescription": "board";
  };
  // Spread onto each column's (or cell's) card container.
  getColumnProps: (columnId: string) => BoardColumnProps;
  // Spread onto each card (with `RowFrame` around it for its menu).
  getCardProps: (
    cardId: string,
    options: { label: string; hasMenu?: boolean; isDisabled?: boolean },
  ) => RowProps;
}

interface Place {
  cell: number;
  index: number;
}

export function useBoardGridFocus({
  columns,
  selectedId,
  onActivate,
  isDisabled = false,
}: UseBoardGridFocusOptions): UseBoardGridFocusReturn {
  const places = new Map<string, Place>();
  for (const [cell, column] of columns.entries()) {
    for (const [index, id] of column.cardIds.entries()) {
      places.set(id, { cell, index });
    }
  }
  const lanes: string[] = [];
  for (const column of columns) {
    const lane = column.lane ?? "";
    if (!lanes.includes(lane)) lanes.push(lane);
  }
  // A lane's cells, in column order.
  const cellsOf = (lane: string) =>
    columns
      .map((column, cell) => ({ column, cell }))
      .filter(({ column }) => (column.lane ?? "") === lane)
      .map(({ cell }) => cell);

  const cardAt = (cell: number, index: number): string | undefined => {
    const ids = columns[cell]?.cardIds ?? [];
    return ids[Math.min(index, ids.length - 1)];
  };

  const onNavigate = (
    e: ReactKeyboardEvent,
    currentId: string,
  ): string | null | undefined => {
    const place = places.get(currentId);
    const column = place ? columns[place.cell] : undefined;
    if (!place || !column) return undefined;
    const ids = column.cardIds;
    const lane = column.lane ?? "";
    const row = cellsOf(lane);
    const x = row.indexOf(place.cell);
    // The same column's cell in the lane `step` away that has cards.
    const verticalHop = (step: 1 | -1): string | null => {
      for (
        let y = lanes.indexOf(lane) + step;
        y >= 0 && y < lanes.length;
        y += step
      ) {
        const cell = cellsOf(lanes[y] ?? "")[x];
        const cards = cell === undefined ? [] : (columns[cell]?.cardIds ?? []);
        if (cards.length > 0) {
          return (step === 1 ? cards[0] : cards[cards.length - 1]) ?? null;
        }
      }
      return null;
    };
    switch (e.key) {
      case "ArrowDown":
        return place.index < ids.length - 1
          ? (ids[place.index + 1] ?? null)
          : verticalHop(1);
      case "ArrowUp":
        return place.index > 0
          ? (ids[place.index - 1] ?? null)
          : verticalHop(-1);
      case "Home":
        return ids[0] ?? null;
      case "End":
        return ids[ids.length - 1] ?? null;
      case "ArrowRight":
      case "ArrowLeft": {
        const step = e.key === "ArrowRight" ? 1 : -1;
        for (let i = x + step; i >= 0 && i < row.length; i += step) {
          const cell = row[i];
          const card =
            cell === undefined ? undefined : cardAt(cell, place.index);
          if (card !== undefined) return card;
        }
        return null;
      }
      default:
        return undefined;
    }
  };

  const list = useRowList({
    ids: columns.flatMap((column) => column.cardIds),
    selectedId,
    selection: "none",
    onActivate,
    hasPaging: false,
    isSpaceActivation: false,
    onNavigate,
    groupOf: (id) => {
      const place = places.get(id);
      return place ? columns[place.cell]?.id : undefined;
    },
    isDisabled,
    role: "group",
  });

  const getColumnProps = (columnId: string): BoardColumnProps => ({
    role: "listbox",
    "aria-label": columns.find((c) => c.id === columnId)?.label ?? columnId,
    "aria-orientation": "vertical",
    "data-board-column": columnId,
  });

  const getCardProps = (
    cardId: string,
    options: { label: string; hasMenu?: boolean; isDisabled?: boolean },
  ): RowProps => {
    const place = places.get(cardId);
    const size = place ? (columns[place.cell]?.cardIds.length ?? 1) : 1;
    return list.getRowProps(cardId, {
      label: options.label,
      posInSet: (place?.index ?? 0) + 1,
      setSize: size,
      hasMenu: options.hasMenu,
      isDisabled: options.isDisabled,
    });
  };

  return {
    boardProps: { ...list.listProps, "aria-roledescription": "board" },
    getColumnProps,
    getCardProps,
    focusRow: list.focusRow,
  };
}
