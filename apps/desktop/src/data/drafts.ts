import {
  createDrafts,
  importDraft,
  isEmptyDraft,
} from "@ai-leash/client/drafts";
import { host } from "../lib/hostApi";
import { LS_KEYS } from "../lib/localStorageKeys";

/** What's written in each message box, here or on a phone: the backend keeps it
 * (`drafts.rs`), this window has a copy until it's saved there. */
export const drafts = createDrafts(
  host.drafts,
  () => localStorage,
  LS_KEYS.draftPrefix,
);

/** Saves what the last run couldn't, and from here on whatever is still waiting
 * when the window closes. */
export function bootDrafts() {
  importOldDrafts();
  drafts.sync();
  window.addEventListener("pagehide", drafts.flush);
}

// Up to 0.2 this window kept each draft's text itself.
function importOldDrafts() {
  const keys = Array.from({ length: localStorage.length }, (_, i) =>
    localStorage.key(i),
  );
  for (const key of keys) {
    if (!key?.startsWith(LS_KEYS.oldThreadDraftPrefix)) continue;
    const threadId = key.slice(LS_KEYS.oldThreadDraftPrefix.length);
    const text = localStorage.getItem(key) ?? "";
    const draft = { text, attachments: [] };
    importDraft(localStorage, LS_KEYS.draftPrefix, { threadId }, draft);
    localStorage.removeItem(key);
  }
}

/** There was one draft for whichever new thread came next: it goes to the
 * project the first one is started in. */
export function importOldNewThreadDraft(projectId: string | null) {
  const text = localStorage.getItem(LS_KEYS.oldNewThreadDraft);
  if (text === null) return;
  localStorage.removeItem(LS_KEYS.oldNewThreadDraft);
  drafts.change({ projectId }, (draft) =>
    isEmptyDraft(draft) ? { ...draft, text } : draft,
  );
}
