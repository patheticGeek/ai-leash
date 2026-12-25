import type { Attachment } from "@ai-leash/core/types";
import { useMemo, useSyncExternalStore } from "react";

// What's being written in a thread, kept on the phone until it's sent: a
// desktop keeps none of its own to share. In storage rather than in a screen,
// as Android ends the page whenever it likes, and what couldn't be sent comes
// back also when its thread was left meanwhile.

export interface Draft {
  text: string;
  /** They lie on the computer already. */
  attachments: Attachment[];
}

const EMPTY: Draft = { text: "", attachments: [] };

const listeners = new Set<() => void>();

const prefixOf = (computerId: string) => `draft ${computerId} `;

export const draftKey = (computerId: string, threadId: string) =>
  prefixOf(computerId) + threadId;

function parse(stored: string | null): Draft {
  if (!stored) return EMPTY;
  try {
    return { ...EMPTY, ...JSON.parse(stored) };
  } catch {
    return EMPTY;
  }
}

/** `null` takes it away. */
export function storeDraft(key: string, value: object | null) {
  if (value) localStorage.setItem(key, JSON.stringify(value));
  else localStorage.removeItem(key);
  for (const listener of listeners) listener();
}

export const readDraft = (key: string) => parse(localStorage.getItem(key));

export const isEmptyDraft = ({ text, attachments }: Draft) =>
  !text && attachments.length === 0;

export function changeDraft(key: string, change: (draft: Draft) => Draft) {
  const next = change(readDraft(key));
  storeDraft(key, isEmptyDraft(next) ? null : next);
}

/** After what's written already. */
export const mentionInDraft = (key: string, mention: string) =>
  changeDraft(key, (draft) => ({
    ...draft,
    text: `${[draft.text.trimEnd(), mention].filter(Boolean).join(" ")} `,
  }));

/** What wasn't sent goes back in the box, before what was written since. */
export function giveBack(key: string, { text, attachments }: Draft) {
  changeDraft(key, (now) => ({
    text: [text, now.text].filter(Boolean).join("\n\n"),
    attachments: [...attachments, ...now.attachments],
  }));
}

/** Of a computer that's removed. */
export function forgetDrafts(computerId: string) {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(prefixOf(computerId))) localStorage.removeItem(key);
  }
}

export function subscribeDrafts(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useDraft(key: string): Draft {
  const stored = useSyncExternalStore(subscribeDrafts, () =>
    localStorage.getItem(key),
  );
  return useMemo(() => parse(stored), [stored]);
}
