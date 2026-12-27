import type { Attachment } from "@ai-leash/core/types";
import { LS_KEYS } from "./localStorageKeys";

// What's in a thread's message box and hasn't been sent: its text is saved as
// the user types (`useThreadInput.ts`), and what the host didn't take comes
// back to it, wherever the user is by then.

export function threadDraftKey(threadId: string): string {
  return `${LS_KEYS.threadDraftPrefix}${threadId}`;
}

export const newThreadDraftKey = LS_KEYS.newThreadDraft;

export function draftKeyForThread(threadId: string | null): string {
  return threadId ? threadDraftKey(threadId) : newThreadDraftKey;
}

export function loadDraft(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export function saveDraft(key: string, text: string) {
  try {
    if (text) localStorage.setItem(key, text);
    else localStorage.removeItem(key);
  } catch {
    // Draft persistence is best-effort when storage is unavailable.
  }
}

/** `text` before what was typed since. */
export const beforeTyped = (text: string, typed: string) =>
  [text, typed].filter(Boolean).join("\n\n");

/** What couldn't be sent. */
export interface ReturnedDraft {
  text: string;
  attachments: Attachment[];
}

// The message boxes on screen, by the draft each shows.
const boxes = new Map<string, (returned: ReturnedDraft) => void>();
// What came back to a draft while its box wasn't. Not saved at once: a box
// that's only hidden still has its own text, and writes that when it's back.
const waiting = new Map<string, ReturnedDraft>();

/** Gives what couldn't be sent back to the draft it was: to the box that shows
 * it, or else to the next that does. */
export function returnDraft(key: string, returned: ReturnedDraft) {
  const box = boxes.get(key);
  if (box) {
    box(returned);
    return;
  }
  const { text = "", attachments = [] } = waiting.get(key) ?? {};
  waiting.set(key, {
    text: beforeTyped(returned.text, text),
    attachments: [...returned.attachments, ...attachments],
  });
}

/** Has a box get what comes back to its draft, and what did before, until the
 * returned function is called. */
export function showDraft(
  key: string,
  onReturned: (returned: ReturnedDraft) => void,
): () => void {
  boxes.set(key, onReturned);
  const returned = waiting.get(key);
  waiting.delete(key);
  if (returned) onReturned(returned);
  return () => {
    if (boxes.get(key) === onReturned) boxes.delete(key);
  };
}

/** The thread is gone, and its draft with it. */
export function dropDraft(threadId: string) {
  const key = threadDraftKey(threadId);
  waiting.delete(key);
  saveDraft(key, "");
}

/** Keeps the text of what's still waiting for its box when the window closes.
 * Its attachments aren't kept, as those in a box aren't. */
export function saveReturnedDrafts() {
  for (const [key, { text }] of waiting) {
    saveDraft(key, beforeTyped(text, loadDraft(key)));
  }
  waiting.clear();
}
