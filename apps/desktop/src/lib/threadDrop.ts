// Mentioning by dragging onto a composer (Task 153): every mounted thread
// composer registers here as a drop target, and each kind of drag reports its
// pointer to this one module. A thread can be dragged (`@thread:<handle>`), and
// so can a task (`@task:<handle>`) and a file, terminal or Browser tab
// (`DropMention`).
//  - A nav panel row drags with HTML5 drag and drop (`threadDragSource`): it
//    carries `THREAD_DRAG_TYPE`, and window-level `dragover`/`drop` listeners,
//    added for that drag only, find the composer under the pointer.
//  - A tab or a board task card drags with dnd-kit, inside contexts the
//    composer isn't part of (the board has its own `DndContext`), so their
//    `onDragMove`/`onDragEnd` call `moveMentionDrag`/`endMentionDrag` with the
//    pointer instead of the composer being a dnd-kit droppable.
// Hovering a composer shows there what a drop would write (`ThreadDropState`);
// dropping writes it, unless it's the dragged thread's own composer.
// "Mention in thread" (`requestMention`) goes to the composer focused last
// that isn't the thread's own.
import {
  mentionToken,
  THREAD_DRAG_TYPE,
  tabMentionText,
  taskMentionText,
  threadMentionText,
} from "@ai-leash/core/text";
import type { ComposerDrop } from "@ai-leash/ui/composer";
import type { DragEvent } from "react";

/** What a drag (or "Mention in thread") writes into a composer. A terminal is a
 * shell tab, an Action's output tab or a background terminal's (`id` is the
 * tab's); a Browser tab is named by its tab id. */
export type DropMention =
  | { kind: "thread"; threadId: string }
  | { kind: "task"; taskId: string }
  | { kind: "file"; path: string }
  | { kind: "terminal" | "browser"; id: string };

/** The token a drop of `mention` writes. */
export function dropMentionText(mention: DropMention): string {
  switch (mention.kind) {
    case "thread":
      return threadMentionText(mention.threadId);
    case "task":
      return taskMentionText(mention.taskId);
    case "file":
      return mentionToken(mention.path);
    default:
      return tabMentionText(mention.kind, mention.id);
  }
}

// What a composer shows while something is dragged over it: the chip a drop
// would add, or a note that a thread can't mention itself.
export type ThreadDropState = ComposerDrop | null;

export interface ThreadDropTarget {
  /** The drop area (the composer's dock), null while unmounted. */
  element: () => HTMLElement | null;
  /** The composer's thread; null for a new thread not sent yet. */
  threadId: string | null;
  /** Writes the mention's token in at the caret. */
  insert: (mention: DropMention) => void;
  setState: (state: ThreadDropState) => void;
}

// In focus order: the last is the composer used most recently.
const targets: ThreadDropTarget[] = [];
// What's being dragged, from any source.
let dragged: DropMention | null = null;
let hovered: ThreadDropTarget | null = null;

// A thread can't mention itself.
const isOwn = (target: ThreadDropTarget, mention: DropMention) =>
  mention.kind === "thread" && mention.threadId === target.threadId;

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
  if (hovered === target) return;
  hovered?.setState(null);
  hovered = target;
  if (target && dragged) {
    const drop = { token: dropMentionText(dragged) };
    target.setState(isOwn(target, dragged) ? "self" : drop);
  }
}

/** A drag started of something a composer can mention. */
export function startMentionDrag(mention: DropMention) {
  dragged = mention;
}

export function startThreadDrag(threadId: string) {
  startMentionDrag({ kind: "thread", threadId });
}

/** The pointer moved during such a drag; returns the composer under it. */
export function moveMentionDrag(x: number, y: number): ThreadDropTarget | null {
  if (!dragged) return null;
  const target = targetAt(x, y);
  hover(target);
  return target;
}

/** The drag ended: at a point (a drop), or without one (cancelled). True if it
 * landed on a composer, a thread's own included, so the drag's own drop
 * (moving a tab or card) should be skipped. */
export function endMentionDrag(x?: number, y?: number): boolean {
  const mention = dragged;
  const target =
    mention && x !== undefined && y !== undefined && targetAt(x, y);
  hover(null);
  dragged = null;
  stopHtmlDrag();
  if (!mention || !target) return false;
  if (!isOwn(target, mention)) target.insert(mention);
  return true;
}

/** "Mention in thread": into the composer used last that isn't the mentioned
 * thread's own. False if there's none to put it in. */
export function requestMention(mention: DropMention): boolean {
  for (let i = targets.length - 1; i >= 0; i--) {
    const t = targets[i];
    if (!isOwn(t, mention) && rectOf(t)) {
      t.insert(mention);
      return true;
    }
  }
  return false;
}

// HTML5 drags (nav panel rows, file-tree rows): the composer under the pointer
// accepts the drop, which then lands here rather than as the message box's own
// text drop.
function onDragOver(e: globalThis.DragEvent) {
  const target = moveMentionDrag(e.clientX, e.clientY);
  if (!target || !dragged) return;
  e.preventDefault();
  if (e.dataTransfer) {
    e.dataTransfer.dropEffect = isOwn(target, dragged) ? "none" : "copy";
  }
}

function onDrop(e: globalThis.DragEvent) {
  if (!dragged || !targetAt(e.clientX, e.clientY)) return;
  e.preventDefault();
  const id = e.dataTransfer?.getData(THREAD_DRAG_TYPE);
  if (id) dragged = { kind: "thread", threadId: id };
  endMentionDrag(e.clientX, e.clientY);
}

function startHtmlDrag(mention: DropMention) {
  startMentionDrag(mention);
  window.addEventListener("dragover", onDragOver);
  window.addEventListener("drop", onDrop);
}

function stopHtmlDrag() {
  window.removeEventListener("dragover", onDragOver);
  window.removeEventListener("drop", onDrop);
}

/** A file-tree row's drag, which carries the file itself (`FilesPanel`):
 * started with its path, ended with null. */
export function dragFileMention(path: string | null) {
  if (path === null) endMentionDrag();
  else startHtmlDrag({ kind: "file", path });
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
      startHtmlDrag({ kind: "thread", threadId });
      onDragChange?.(true);
    },
    onDragEnd: () => {
      endMentionDrag();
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
