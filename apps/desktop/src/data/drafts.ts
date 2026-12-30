import {
  giveBack as giveBackTo,
  useDraft as useDraftOf,
} from "@ai-leash/client/compose";
import {
  createDrafts,
  type DraftContent,
  importDraft,
  isEmptyDraft,
} from "@ai-leash/core/host";
import type { DraftOf } from "@ai-leash/core/types";
import { host } from "../lib/host";
import { LS_KEYS } from "../lib/localStorageKeys";

/** What's written in each message box and isn't sent yet, here or on a phone:
 * the host keeps it, and this window has a copy until it's saved there. */
export const drafts = createDrafts({
  host,
  storage: localStorage,
  prefix: LS_KEYS.draftPrefix,
  schedule: (run, ms) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
});

/** A message box's draft, as it's written here or elsewhere. */
export function useDraft(of: DraftOf): DraftContent {
  return useDraftOf(drafts, of);
}

/** Puts what couldn't be sent back in the box it was written in, before what
 * was typed there since. */
export function giveBack(of: DraftOf, returned: DraftContent) {
  giveBackTo(drafts, of, returned);
}

/** Gives the host what the last run couldn't, and from here on saves what's
 * still waiting when the window closes. */
export async function bootDrafts(): Promise<void> {
  window.addEventListener("pagehide", drafts.flush);
  importOldDrafts();
  await drafts.sync();
}

// Up to 0.2 the window kept each draft's text itself.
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

/** There was one draft for whichever new thread came next: the first that's
 * started now gets it. */
export function importOldNewThreadDraft(of: DraftOf) {
  const text = localStorage.getItem(LS_KEYS.oldNewThreadDraft);
  if (text === null) return;
  localStorage.removeItem(LS_KEYS.oldNewThreadDraft);
  drafts.change(of, (draft) =>
    isEmptyDraft(draft) ? { ...draft, text, attachments: [] } : draft,
  );
}
