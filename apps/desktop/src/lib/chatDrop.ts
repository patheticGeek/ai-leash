// Referencing a chat by dragging it onto a composer (Task 153): every
// mounted chat composer registers here as a drop target, and each kind of
// drag reports its pointer to this one module.
//  - A sidebar row drags with HTML5 drag and drop (`chatDragSource`): it
//    carries `CHAT_DRAG_TYPE`, and window-level `dragover`/`drop` listeners,
//    added for that drag only, find the composer under the pointer.
//  - A chat tab or a board task card drags with dnd-kit, inside contexts the
//    composer isn't part of (the board has its own `DndContext`), so their
//    `onDragMove`/`onDragEnd` call `moveChatDrag`/`endChatDrag` with the
//    pointer instead of the composer being a dnd-kit droppable.
// Hovering a composer shows its drop hint (`ChatDropState`); dropping inserts
// `@chat:<handle> ` there, unless it's the dragged chat's own composer.
// "Reference in chat" (`requestChatMention`) goes to the composer focused
// last that isn't the chat's own.
import type { DragEvent } from "react";
import { CHAT_DRAG_TYPE, chatMentionToken } from "./mentions";

// What a composer shows while a chat is dragged over it: a drop target, or
// a note that a chat can't reference itself.
export type ChatDropState = "reference" | "self" | null;

export interface ChatDropTarget {
  /** The drop area (the composer's dock), null while unmounted. */
  element: () => HTMLElement | null;
  /** The composer's chat; null for a new thread not sent yet. */
  sessionId: string | null;
  /** Writes `conversationId`'s token in at the caret. */
  insert: (conversationId: string) => void;
  setState: (state: ChatDropState) => void;
}

// In focus order: the last is the composer used most recently.
const targets: ChatDropTarget[] = [];
// The chat being dragged, from any source.
let dragged: string | null = null;
let hovered: ChatDropTarget | null = null;

function onFocusIn(e: FocusEvent) {
  const i = targets.findIndex((t) =>
    t.element()?.contains(e.target as Node | null),
  );
  if (i >= 0) targets.push(...targets.splice(i, 1));
}

/** Adds a composer; returns its removal. */
export function registerChatDropTarget(target: ChatDropTarget): () => void {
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
function rectOf(target: ChatDropTarget): DOMRect | null {
  const el = target.element();
  if (!el?.isConnected) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? r : null;
}

function targetAt(x: number, y: number): ChatDropTarget | null {
  for (let i = targets.length - 1; i >= 0; i--) {
    const r = rectOf(targets[i]);
    if (r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
      return targets[i];
    }
  }
  return null;
}

function hover(target: ChatDropTarget | null) {
  if (hovered !== target) hovered?.setState(null);
  hovered = target;
  target?.setState(target.sessionId === dragged ? "self" : "reference");
}

/** A chat started being dragged. */
export function startChatDrag(conversationId: string) {
  dragged = conversationId;
}

/** The pointer moved during a chat drag; returns the composer under it. */
export function moveChatDrag(x: number, y: number): ChatDropTarget | null {
  if (!dragged) return null;
  const target = targetAt(x, y);
  hover(target);
  return target;
}

/** The chat drag ended: at a point (a drop), or without one (cancelled).
 * True if it landed on a composer, its own included, so the drag's own
 * drop (moving a tab or card) should be skipped. */
export function endChatDrag(x?: number, y?: number): boolean {
  const id = dragged;
  const target = id && x !== undefined && y !== undefined && targetAt(x, y);
  hover(null);
  dragged = null;
  stopHtmlDrag();
  if (!id || !target) return false;
  if (target.sessionId !== id) target.insert(id);
  return true;
}

/** "Reference in chat": into the composer used last that isn't the chat's
 * own. False if there's none to put it in. */
export function requestChatMention(conversationId: string): boolean {
  for (let i = targets.length - 1; i >= 0; i--) {
    const t = targets[i];
    if (t.sessionId !== conversationId && rectOf(t)) {
      t.insert(conversationId);
      return true;
    }
  }
  return false;
}

// HTML5 drags (sidebar rows): the composer under the pointer accepts the
// drop, which then lands here rather than as the textarea's own text drop.
function onDragOver(e: globalThis.DragEvent) {
  const target = moveChatDrag(e.clientX, e.clientY);
  if (!target) return;
  e.preventDefault();
  if (e.dataTransfer) {
    e.dataTransfer.dropEffect = target.sessionId === dragged ? "none" : "copy";
  }
}

function onDrop(e: globalThis.DragEvent) {
  if (!dragged || !targetAt(e.clientX, e.clientY)) return;
  e.preventDefault();
  const id = e.dataTransfer?.getData(CHAT_DRAG_TYPE);
  if (id) dragged = id;
  endChatDrag(e.clientX, e.clientY);
}

function stopHtmlDrag() {
  window.removeEventListener("dragover", onDragOver);
  window.removeEventListener("drop", onDrop);
}

/** Props that make an element drag `conversationId` (HTML5): onto a
 * composer to reference it, or anywhere that takes text as its token. */
export function chatDragSource(
  conversationId: string,
  onDragChange?: (isDragging: boolean) => void,
) {
  return {
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData(CHAT_DRAG_TYPE, conversationId);
      e.dataTransfer.setData("text/plain", chatMentionToken(conversationId));
      e.dataTransfer.effectAllowed = "copy";
      startChatDrag(conversationId);
      window.addEventListener("dragover", onDragOver);
      window.addEventListener("drop", onDrop);
      onDragChange?.(true);
    },
    onDragEnd: () => {
      endChatDrag();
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
