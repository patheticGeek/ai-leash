import { LS_KEYS } from "./localStorageKeys";

// Shared by `useThreadInput.ts` (reads/writes the draft as the user types) and
// `threadSlice.ts`'s `deleteThread` (removes it once the
// thread it belongs to is gone for good) — kept in one place so the
// key format can't drift between the two.
export function threadDraftKey(threadId: string): string {
  return `${LS_KEYS.threadDraftPrefix}${threadId}`;
}

export const newThreadDraftKey = LS_KEYS.newThreadDraft;

export function draftKeyForThread(threadId: string | null): string {
  return threadId ? threadDraftKey(threadId) : newThreadDraftKey;
}
