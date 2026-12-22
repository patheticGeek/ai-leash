// Mentioning a thread by dragging it onto a composer (Task 153): every
// mounted thread composer registers here as a drop target, and each kind of
// drag reports its pointer to this one module.
//  - A nav panel row drags with HTML5 drag and drop (`threadDragSource`): it
//    carries `THREAD_DRAG_TYPE`, and window-level `dragover`/`drop` listeners,
//    added for that drag only, find the composer under the pointer.
//  - A thread tab or a board task card drags with dnd-kit, inside contexts the
//    composer isn't part of (the board has its own `DndContext`), so their
//    `onDragMove`/`onDragEnd` call `moveThreadDrag`/`endThreadDrag` with the
//    pointer instead of the composer being a dnd-kit droppable.
// Hovering a composer shows its drop hint (`ThreadDropState`); dropping inserts
// `@thread:<handle> ` there, unless it's the dragged thread's own composer.
// "Mention in thread" (`requestThreadMention`) goes to the composer focused
// last that isn't the thread's own.
import { THREAD_DRAG_TYPE, threadMentionText } from "@ai-leash/core/text";
import type { DragEvent } from "react";

// What a composer shows while a thread is dragged over it: a drop target, or
// a note that a thread can't mention itself.
export type ThreadDropState = "mention" | "self" | null;

export interface ThreadDropTarget {
  /** The drop area (the composer's dock), null while unmounted. */
  element: () => HTMLElement | null;
  /** The composer's thread; null for a new thread not sent yet. */
  threadId: string | null;
  /** Writes `threadId`'s token in at the caret. */
  insert: (threadId: string) => void;
  setState: (state: ThreadDropState) => void;
}

// In focus order: the last is the composer used most recently.
const targets: ThreadDropTarget[] = [];
// The thread being dragged, from any source.
let dragged: string | null = null;
let hovered: ThreadDropTarget | null = null;

function onFocusIn(e: FocusEvent) {
  const i = targets.findIndex((t) =>
    t.element()?.contains(e.target as Node | null),
  );
  if (i >= 0) targets.push(...targets.splice(i, 1));
}

/** Adds a composer; returns its removal. */
export function registerThreadDropTarget(target: ThreadDropTarget): () => void {
  if (targets.length === 0) document.addEventListener("focusin", onFocusIn);
  targets.push(target);
  return () => {
    const i = targets.indexOf(target);
    if (i >= 0) targets.splice(i, 1);
    if (hovered === target) hovered = null;
    if (targets.length === 0) {
      document.removeEventListener("focusin", onFocusIn);
    }
  };
}

// On screen: a hidden tab's composer has no box.
function rectOf(target: ThreadDropTarget): DOMRect | null {
  const el = target.element();
  if (!el?.isConnected) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? r : null;
}

function targetAt(x: number, y: number): ThreadDropTarget | null {
  for (let i = targets.length - 1; i >= 0; i--) {
    const r = rectOf(targets[i]);
    if (r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
      return targets[i];
    }
  }
  return null;
}

function hover(target: ThreadDropTarget | null) {
  if (hovered !== target) hovered?.setState(null);
  hovered = target;
  target?.setState(target.threadId === dragged ? "self" : "mention");
}

/** A thread started being dragged. */
export function startThreadDrag(threadId: string) {
  dragged = threadId;
}

/** The pointer moved during a thread drag; returns the composer under it. */
export function moveThreadDrag(x: number, y: number): ThreadDropTarget | null {
  if (!dragged) return null;
  const target = targetAt(x, y);
  hover(target);
  return target;
}

/** The thread drag ended: at a point (a drop), or without one (cancelled).
 * True if it landed on a composer, its own included, so the drag's own
 * drop (moving a tab or card) should be skipped. */
export function endThreadDrag(x?: number, y?: number): boolean {
  const id = dragged;
  const target = id && x !== undefined && y !== undefined && targetAt(x, y);
  hover(null);
  dragged = null;
  stopHtmlDrag();
  if (!id || !target) return false;
  if (target.threadId !== id) target.insert(id);
  return true;
}

/** "Mention in thread": into the composer used last that isn't the thread's
 * own. False if there's none to put it in. */
export function requestThreadMention(threadId: string): boolean {
  for (let i = targets.length - 1; i >= 0; i--) {
    const t = targets[i];
    if (t.threadId !== threadId && rectOf(t)) {
      t.insert(threadId);
      return true;
    }
  }
  return false;
}

// HTML5 drags (nav panel rows): the composer under the pointer accepts the
// drop, which then lands here rather than as the textarea's own text drop.
function onDragOver(e: globalThis.DragEvent) {
  const target = moveThreadDrag(e.clientX, e.clientY);
  if (!target) return;
  e.preventDefault();
  if (e.dataTransfer) {
    e.dataTransfer.dropEffect = target.threadId === dragged ? "none" : "copy";
  }
}

function onDrop(e: globalThis.DragEvent) {
  if (!dragged || !targetAt(e.clientX, e.clientY)) return;
  e.preventDefault();
  const id = e.dataTransfer?.getData(THREAD_DRAG_TYPE);
  if (id) dragged = id;
  endThreadDrag(e.clientX, e.clientY);
}

function stopHtmlDrag() {
  window.removeEventListener("dragover", onDragOver);
  window.removeEventListener("drop", onDrop);
}

/** Props that make an element drag `threadId` (HTML5): onto a
 * composer to mention it, or anywhere that takes text as its token. */
export function threadDragSource(
  threadId: string,
  onDragChange?: (isDragging: boolean) => void,
) {
  return {
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData(THREAD_DRAG_TYPE, threadId);
      e.dataTransfer.setData("text/plain", threadMentionText(threadId));
      e.dataTransfer.effectAllowed = "copy";
      startThreadDrag(threadId);
      window.addEventListener("dragover", onDragOver);
      window.addEventListener("drop", onDrop);
      onDragChange?.(true);
    },
    onDragEnd: () => {
      endThreadDrag();
      onDragChange?.(false);
    },
  };
}

/** Where the pointer is during a dnd-kit drag (a tab's, a task card's):
 * where it went down plus how far the drag has moved. */
export function dragPointer({
  activatorEvent,
  delta,
}: {
  activatorEvent: Event | null;
  delta: { x: number; y: number };
}): { x: number; y: number } | null {
  if (!(activatorEvent instanceof PointerEvent)) return null;
  return {
    x: activatorEvent.clientX + delta.x,
    y: activatorEvent.clientY + delta.y,
  };
}
