// The keyboard model every list of rows shares (docs/design-guide.md, "Lists
// and keyboard"; the plan's decision 6): one tab stop, arrows inside, typeahead,
// Enter to activate, Shift+F10 / the Menu key for the row's menu, and focus
// that is never lost. `RowList`, `TreeRows` and `useBoardGridFocus` are built
// on it; a list whose rows aren't `SideNavItem`s uses it directly.
//
// Built on Astryx: `useListFocus` (roving tabindex, ↑↓ Home End PgUp PgDn) and
// `useTypeahead`. What it adds on top:
// - Tab enters at the selected row (else the last-focused, else the first):
//   the hook keeps whichever row holds `tabindex="0"`, and while focus is
//   outside the list that stop is moved to the selected row.
// - Enter (and Space, unless typeahead is mid-word) calls `onActivate`, or
//   without one clicks the row, for rows that carry their own `onClick`.
// - Typeahead starts on a letter or digit only, so a bare-key shortcut of the
//   app's (`/`) still works with focus on a row.
// - Shift+F10 / the Menu key dispatch a keyboard-style `contextmenu` event
//   on the row (coordinates 0,0, detail 0), which Astryx's `ContextMenu`
//   anchors to the row and closes back onto it (`RowFrame` wraps the row in
//   one). The browser's own keyboard `contextmenu` that may follow is
//   dropped (`isEchoOfKeyboardMenu`).
// - Trees: → expands or goes to the first child, ← collapses or goes to the
//   parent (read from `aria-expanded` / `aria-level`, as Astryx's own
//   `useTreeFocus` does).
// - Focus is never lost: rows are tracked by id, so a re-render keeps focus
//   on the same row, and when the focused row goes away focus moves to the
//   next row, else the previous one. If focus had left for a menu or dialog
//   the row opened (a delete confirmation), the tab stop moves at once and
//   focus follows when that layer closes and leaves focus nowhere.
//
// - Lists nest: a list inside another's DOM (the icon rail's flyouts, which
//   render inline) keeps its rows and keys to itself (`data-row-list`), and a
//   list inside a popover or dialog still has its keys.
// - `toolbar`: a strip of buttons (the icon rail) with the same single tab
//   stop, arrows and row menus; its rows keep their own button role.
//
// Rows are found in the DOM by `data-row-id` (on the focusable element, from
// `getRowProps`) and `data-row-frame` (on the row's wrapper, which also holds
// its tabIndex=-1 buttons, from `RowFrame`).

import { useListFocus, useTypeahead } from "@astryxdesign/core/hooks";
import type {
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useEffect, useLayoutEffect, useRef } from "react";

export type RowListSelection = "current" | "selected" | "none";

export interface UseRowListOptions {
  // The rows on screen, in order, by id.
  ids: readonly string[];
  // The row Tab enters at, and the one announced as current or selected.
  selectedId?: string | null;
  // How `selectedId` is announced: `aria-current` for navigation (the nav
  // panel: "the thread you're in"), `aria-selected` for a picker, or not at
  // all (the board: it only sets where Tab enters).
  selection?: RowListSelection;
  // Enter or Space on the row. Without it they click the row, so a view whose
  // rows each have their own `onClick` needn't map ids back to actions.
  onActivate?: (id: string) => void;
  // PgUp/PgDn move a screenful (Astryx `useListFocus` paging). Default on.
  hasPaging?: boolean;
  // Whether Space activates the row (default on). The board turns it off,
  // leaving Space to dnd-kit's keyboard sensor.
  isSpaceActivation?: boolean;
  // Enter activates the row (default on). Off for a list inside something that
  // has its own use for Enter (a prompt's options), which then gets the key.
  isEnterActivation?: boolean;
  // Letters and digits jump to a row (default on). Off where they're keys of
  // their own (a prompt's `1`-`9`).
  hasTypeahead?: boolean;
  // Tree rows: ← → expand, collapse and move between levels.
  onExpandedChange?: (id: string, isExpanded: boolean) => void;
  // Keys the caller moves focus for itself (the board's columns), before the
  // list's own: return the row to focus, null to stay put, or undefined to
  // leave the key to the list.
  onNavigate?: (
    event: ReactKeyboardEvent,
    currentId: string,
  ) => string | null | undefined;
  // Rows that belong together (the board's columns): after a delete, focus
  // prefers a neighbour in the same group.
  groupOf?: (id: string) => string | undefined;
  // Suspends every key (e.g. while dnd-kit drags a card by keyboard).
  isDisabled?: boolean;
  // The container's role. Default "listbox".
  role?: RowListRole;
}

export type RowListRole = "listbox" | "tree" | "group" | "toolbar";

export interface RowPropsOptions {
  // The row's text: its accessible name in typeahead (not the badges and
  // times around it).
  label: string;
  // 1-based position and the size of the row's own set (its siblings).
  posInSet: number;
  setSize: number;
  isDisabled?: boolean;
  // Tree rows.
  level?: number;
  // Defined on a tree row that has (or may load) children.
  isExpanded?: boolean;
  // The row has a menu (Shift+F10 opens it).
  hasMenu?: boolean;
}

// What `getRowProps` returns: spread onto the row's focusable element.
export interface RowProps {
  // Undefined in a toolbar, whose rows stay buttons.
  role?: "option" | "treeitem";
  "data-row-id": string;
  "data-row-label": string;
  "data-row-expanded"?: "true" | "false";
  "aria-posinset"?: number;
  "aria-setsize"?: number;
  "aria-level"?: number;
  "aria-expanded"?: boolean;
  "aria-selected"?: boolean;
  "aria-current"?: "page";
  "aria-disabled"?: true;
  "aria-keyshortcuts"?: string;
}

export interface RowListHandle {
  // Moves focus to a row (and the tab stop with it), e.g. after a dialog the
  // row opened closes by a path Astryx's focus return doesn't cover.
  focusRow: (id: string) => void;
}

export interface UseRowListReturn extends RowListHandle {
  // Spread onto the list's container (an Astryx `VStack`).
  listProps: {
    ref: React.RefObject<HTMLElement | null>;
    role: RowListRole;
    "data-row-list": "";
    onKeyDown: (e: ReactKeyboardEvent) => void;
    onFocus: (e: ReactFocusEvent) => void;
    onBlur: (e: ReactFocusEvent) => void;
  };
  getRowProps: (id: string, options: RowPropsOptions) => RowProps;
}

const ROW_SELECTOR = "[data-row-id]";
const LIST_SELECTOR = "[data-row-list]";
// Astryx `useTypeahead`'s own reset time.
const TYPEAHEAD_MS = 750;
// Where focus goes when a row opens something on top of the list.
const LAYER_SELECTOR =
  '[role="menu"], [role="dialog"], [role="alertdialog"], dialog, [popover]';
// Keys inside these belong to them, not to the list (a row's menu renders
// inside the row's frame in the DOM; a rename field sits in a row).
const OWN_KEYS_SELECTOR = `${LAYER_SELECTOR}, input, textarea, select, [contenteditable="true"]`;

// When `openRowMenu` last opened a menu, so the browser's own `contextmenu`
// for the same Shift+F10 is dropped. Module-wide: one keyboard, one menu.
let lastKeyboardMenuAt = -Infinity;

// Opens the row's menu as the keyboard does: a `contextmenu` event at 0,0
// with no clicks, which Astryx's `ContextMenu` anchors to the row itself.
export function openRowMenu(row: HTMLElement): void {
  lastKeyboardMenuAt = performance.now();
  row.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 0,
      clientY: 0,
      detail: 0,
    }),
  );
}

// The browser's own keyboard `contextmenu` right after `openRowMenu` opened
// the menu for the same key press.
export function isEchoOfKeyboardMenu(e: { nativeEvent: MouseEvent }): boolean {
  const event = e.nativeEvent;
  return (
    event.isTrusted &&
    event.clientX === 0 &&
    event.clientY === 0 &&
    event.detail === 0 &&
    performance.now() - lastKeyboardMenuAt < 1000
  );
}

function isMenuKey(e: ReactKeyboardEvent): boolean {
  return (e.key === "F10" && e.shiftKey) || e.key === "ContextMenu";
}

// The layer `el` is in that sits on top of `list`: not one the list itself is
// inside (a flyout or dialog holding the list).
function layerOver(
  el: Element | null | undefined,
  list: HTMLElement,
  selector: string = LAYER_SELECTOR,
): Element | null {
  const layer = el?.closest(selector) ?? null;
  return layer?.contains(list) ? null : layer;
}

// Whether `el` is this list's, not a nested list's.
function isOwn(el: Element | null, list: HTMLElement | null): boolean {
  return el?.closest(LIST_SELECTOR) === list;
}

function rowIdOf(el: Element | null): string | undefined {
  const row = el?.closest<HTMLElement>(ROW_SELECTOR);
  if (row) return row.dataset.rowId;
  return el?.closest<HTMLElement>("[data-row-frame]")?.dataset.rowFrame;
}

function isFocusLost(active: Element | null): boolean {
  return active == null || active === document.body || !active.isConnected;
}

// Focus is nowhere useful: lost, or parked by a closing layer's focus return
// on the list itself or a container around it (Astryx falls back to the
// nearest focusable ancestor of a removed opener).
function isFocusAdrift(active: Element | null, list: HTMLElement): boolean {
  return (
    isFocusLost(active) || active === list || (active?.contains(list) ?? false)
  );
}

// The row that takes focus when `gone` disappears: the next one that's still
// there, else the previous one; within `gone`'s group first when there are
// groups.
function neighbourOf(
  previous: readonly { id: string; group?: string }[],
  present: ReadonlySet<string>,
  gone: string,
): string | null {
  const at = previous.findIndex((row) => row.id === gone);
  if (at < 0) return null;
  const group = previous[at]?.group;
  const passes = group === undefined ? [false] : [true, false];
  for (const sameGroupOnly of passes) {
    const fits = (row: { id: string; group?: string }) =>
      present.has(row.id) && (!sameGroupOnly || row.group === group);
    for (let i = at + 1; i < previous.length; i++) {
      const row = previous[i];
      if (row && fits(row)) return row.id;
    }
    for (let i = at - 1; i >= 0; i--) {
      const row = previous[i];
      if (row && fits(row)) return row.id;
    }
  }
  return null;
}

export interface RowPropsContext {
  role: RowListRole;
  selection: RowListSelection;
  isSelected: boolean;
}

// `getRowProps` without the list, for a memoized row that renders itself
// from plain props and must not re-render when its list does.
export function rowPropsFor(
  id: string,
  options: RowPropsOptions,
  { role, selection, isSelected }: RowPropsContext,
): RowProps {
  const isTree = role === "tree";
  const props: RowProps = {
    "data-row-id": id,
    "data-row-label": options.label,
  };
  if (role !== "toolbar") {
    props.role = isTree ? "treeitem" : "option";
    props["aria-posinset"] = options.posInSet;
    props["aria-setsize"] = options.setSize;
  }
  if (isTree) props["aria-level"] = options.level ?? 1;
  if (options.isExpanded !== undefined) {
    props["aria-expanded"] = options.isExpanded;
    props["data-row-expanded"] = options.isExpanded ? "true" : "false";
  }
  if (selection === "selected") props["aria-selected"] = isSelected;
  else if (selection === "current" && isSelected) {
    props["aria-current"] = "page";
  }
  if (options.isDisabled) props["aria-disabled"] = true;
  if (options.hasMenu) props["aria-keyshortcuts"] = "Shift+F10";
  return props;
}

// A key that can start a typeahead word.
function startsWord(key: string): boolean {
  return /^[\p{L}\p{N}]$/u.test(key);
}

export function useRowList({
  ids,
  selectedId,
  selection = "current",
  onActivate,
  hasPaging = true,
  isSpaceActivation = true,
  isEnterActivation = true,
  hasTypeahead = true,
  onExpandedChange,
  onNavigate,
  groupOf,
  isDisabled = false,
  role = "listbox",
}: UseRowListOptions): UseRowListReturn {
  const isTree = role === "tree";
  const focus = useListFocus({
    itemSelector: ROW_SELECTOR,
    boundarySelector: LIST_SELECTOR,
    wrap: false,
    hasPaging,
    hasRovingTabIndex: true,
  });
  const { listRef, getItems, focusItem } = focus;

  const rowElement = (id: string) =>
    getItems().find((el) => el.dataset.rowId === id);

  const focusRow = (id: string) => {
    const index = getItems().findIndex((el) => el.dataset.rowId === id);
    if (index >= 0) focusItem(index);
  };

  // Moves the tab stop without moving focus.
  const placeTabStop = (id: string) => {
    const rows = getItems();
    const target = rows.find((el) => el.dataset.rowId === id);
    if (!target) return;
    for (const el of rows)
      el.setAttribute("tabindex", el === target ? "0" : "-1");
  };

  const typeahead = useTypeahead({
    getItemLabels: () => getItems().map((el) => el.dataset.rowLabel ?? null),
    onMatch: focusItem,
    getCurrentIndex: () => {
      const id = rowIdOf(document.activeElement);
      return getItems().findIndex((el) => el.dataset.rowId === id);
    },
    isDisabled: (index) =>
      getItems()[index]?.getAttribute("aria-disabled") === "true",
  });

  // When typeahead last took a key: punctuation and Space extend a word being
  // typed, but don't start one.
  const lastTypedAt = useRef(-Infinity);

  // The row focus is on (or last was), whether focus is inside the list, and
  // whether it left for a layer (menu, dialog) on top of it.
  const tracked = useRef<{
    id: string | null;
    isInside: boolean;
    isInLayer: boolean;
  }>({ id: null, isInside: false, isInLayer: false });
  // The rows of the last commit, for finding a gone row's neighbour.
  const previousRows = useRef<{ id: string; group?: string }[]>([]);
  // Waiting for a layer to close, to put focus on this row.
  const pending = useRef<{ id: string; timer: number } | null>(null);

  const stopPending = () => {
    if (pending.current) window.clearInterval(pending.current.timer);
    pending.current = null;
  };

  // After the layer focus went to closes: if it left focus nowhere, the row.
  const awaitLayerClose = (id: string) => {
    stopPending();
    const timer = window.setInterval(() => {
      const active = document.activeElement;
      const list = listRef.current;
      if (!list) {
        stopPending();
      } else if (isFocusAdrift(active, list)) {
        stopPending();
        focusRow(id);
      } else if (!layerOver(active, list)) {
        stopPending();
      }
    }, 50);
    pending.current = { id, timer };
  };

  useEffect(
    () => () => {
      if (pending.current) window.clearInterval(pending.current.timer);
    },
    [],
  );

  // Runs after `useListFocus`'s own repair of the tab stop, on every commit.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const rows = getItems();
    // Astryx's SideNavItem owns `aria-expanded` on its button and clears it
    // when it doesn't fold itself; put the tree's own state back.
    for (const el of rows) {
      const expanded = el.dataset.rowExpanded;
      if (
        expanded !== undefined &&
        el.getAttribute("aria-expanded") !== expanded
      ) {
        el.setAttribute("aria-expanded", expanded);
      }
    }
    const present = new Set(ids);
    const previous = previousRows.current;
    previousRows.current = ids.map((id) => ({ id, group: groupOf?.(id) }));
    const active = document.activeElement;
    const state = tracked.current;
    if (state.id !== null) {
      if (present.has(state.id)) {
        // Same row, new element (it re-rendered as something else).
        if (state.isInside && isFocusAdrift(active, list)) focusRow(state.id);
      } else {
        const next = neighbourOf(previous, present, state.id);
        state.id = next;
        if (next !== null) {
          if (
            state.isInside &&
            (isFocusAdrift(active, list) || !list.contains(active))
          ) {
            focusRow(next);
          } else if (!state.isInside && state.isInLayer) {
            placeTabStop(next);
            awaitLayerClose(next);
            return;
          }
        }
      }
    }
    // Tab comes back in at the selected row.
    if (
      !list.contains(active) &&
      selectedId != null &&
      present.has(selectedId)
    ) {
      placeTabStop(selectedId);
    }
  });

  const onFocus = (e: ReactFocusEvent) => {
    if (!isOwn(e.target as Element, listRef.current)) return;
    const id = rowIdOf(e.target as Element);
    if (id === undefined) {
      // Something focused the list itself, or a menu inside it. A closing
      // layer's focus return parks focus on the list (or around it) on its
      // way: once that settles, the waiting row or the tab stop takes it.
      if (e.target === listRef.current && !pending.current) {
        window.setTimeout(() => {
          const list = listRef.current;
          if (!list || !isFocusAdrift(document.activeElement, list)) return;
          const stop = getItems().find(
            (el) => el.getAttribute("tabindex") === "0",
          );
          if (stop?.dataset.rowId) focusRow(stop.dataset.rowId);
        }, 0);
      }
      return;
    }
    // A mouse can focus any row; the tab stop goes with it.
    placeTabStop(id);
    stopPending();
    const state = tracked.current;
    state.id = id;
    state.isInside = true;
    state.isInLayer = false;
  };

  const onBlur = (e: ReactFocusEvent) => {
    const list = listRef.current;
    const next = e.relatedTarget as Element | null;
    if (!list || (next && list.contains(next))) return;
    const state = tracked.current;
    if (next) {
      state.isInside = false;
      state.isInLayer = layerOver(next, list) !== null;
      // Tab comes back in at the selected row.
      if (selectedId != null && ids.includes(selectedId)) {
        placeTabStop(selectedId);
      }
      return;
    }
    // Focus went nowhere: the row was removed (keep tracking it, the next
    // commit moves focus on) or the user clicked something unfocusable.
    const id = state.id;
    window.setTimeout(() => {
      const row = id === null ? undefined : rowElement(id);
      if (row?.isConnected && !list.contains(document.activeElement)) {
        state.isInside = false;
        if (selectedId != null && ids.includes(selectedId)) {
          placeTabStop(selectedId);
        }
      }
    }, 0);
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    const list = listRef.current;
    const target = e.target as HTMLElement;
    if (
      isDisabled ||
      e.defaultPrevented ||
      !list ||
      !isOwn(target, list) ||
      layerOver(target, list, OWN_KEYS_SELECTOR) !== null
    ) {
      return;
    }
    const id = rowIdOf(target);
    const row = id === undefined ? undefined : rowElement(id);
    // Focus on one of the row's own buttons (a mouse put it there): the
    // keys act from the row.
    if (row && row !== target) {
      row.focus();
    }
    if (isMenuKey(e)) {
      if (row) {
        e.preventDefault();
        openRowMenu(row);
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const isMidWord = e.timeStamp - lastTypedAt.current < TYPEAHEAD_MS;
    if (
      hasTypeahead &&
      (isMidWord || startsWord(e.key)) &&
      typeahead.onKeyDown(e)
    ) {
      lastTypedAt.current = e.timeStamp;
      e.preventDefault();
      return;
    }
    if (e.key === "Enter" && !isEnterActivation) return;
    if (e.key === "Enter" || (e.key === " " && isSpaceActivation)) {
      if (row && id !== undefined) {
        e.preventDefault();
        if (row.getAttribute("aria-disabled") === "true") return;
        if (onActivate) onActivate(id);
        else row.click();
      }
      return;
    }
    if (row && id !== undefined && onNavigate) {
      const next = onNavigate(e, id);
      if (next !== undefined) {
        e.preventDefault();
        if (next !== null) focusRow(next);
        return;
      }
    }
    if (isTree && row && id !== undefined) {
      const rows = getItems();
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        const expanded = row.getAttribute("aria-expanded");
        const at = rows.indexOf(row);
        const level = Number(row.getAttribute("aria-level") ?? "1");
        if (e.key === "ArrowRight") {
          if (expanded === "false") onExpandedChange?.(id, true);
          else if (expanded === "true") {
            const child = rows[at + 1];
            if (child && Number(child.getAttribute("aria-level")) > level) {
              focusItem(at + 1);
            }
          }
        } else if (expanded === "true") {
          onExpandedChange?.(id, false);
        } else {
          for (let i = at - 1; i >= 0; i--) {
            if (Number(rows[i]?.getAttribute("aria-level")) < level) {
              focusItem(i);
              break;
            }
          }
        }
        return;
      }
    }
    focus.handleKeyDown(e);
  };

  const getRowProps = (id: string, options: RowPropsOptions): RowProps =>
    rowPropsFor(id, options, {
      role,
      selection,
      isSelected: id === selectedId,
    });

  return {
    listProps: {
      ref: listRef,
      role,
      "data-row-list": "",
      onKeyDown,
      onFocus,
      onBlur,
    },
    getRowProps,
    focusRow,
  };
}
