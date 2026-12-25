import {
  createDrafts,
  type Drafts,
  importDraft,
  NO_DRAFT,
  useDraft as useDraftOf,
} from "@ai-leash/client/drafts";
import type { Draft, DraftOf, DraftsApi } from "@ai-leash/core/host";
import { nextProjectId } from "./newThreadSettings";
import { parseStored } from "./stored";

// What's being written in a thread, shared with the computer's window and any
// other phone. The phone has a copy: it shows at once, and what the computer
// couldn't be given waits there.

/** One message box: whose of a computer's drafts it shows. */
export interface DraftBox {
  drafts: Drafts;
  of: DraftOf;
}

const prefixOf = (computerId: string) => `message ${computerId} `;

export function createComputerDrafts(host: DraftsApi, computerId: string) {
  importOldDrafts(computerId);
  return createDrafts(host, () => localStorage, prefixOf(computerId));
}

/** They were the phone's alone, with one for whichever new thread came next. */
function importOldDrafts(computerId: string) {
  const old = `draft ${computerId} `;
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(old)) continue;
    const id = key.slice(old.length);
    // A thread's id has none, what `stored.ts` keeps under these names does.
    if (id.includes(" ")) continue;
    const of =
      id === "new"
        ? { projectId: nextProjectId(computerId) ?? null }
        : { threadId: id };
    const draft = parseStored(localStorage.getItem(key), NO_DRAFT);
    importDraft(localStorage, prefixOf(computerId), of, draft);
    localStorage.removeItem(key);
  }
}

/** Of a computer that's removed. */
export function forgetDrafts(computerId: string) {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(prefixOf(computerId))) localStorage.removeItem(key);
  }
}

export const useDraft = ({ drafts, of }: DraftBox) => useDraftOf(drafts, of);

export const readDraft = ({ drafts, of }: DraftBox) => drafts.read(of);

export const changeDraft = (
  { drafts, of }: DraftBox,
  change: (draft: Draft) => Draft,
) => drafts.change(of, change);

/** After what's written already. */
export const mentionInDraft = (box: DraftBox, mention: string) =>
  changeDraft(box, (draft) => ({
    ...draft,
    text: `${[draft.text.trimEnd(), mention].filter(Boolean).join(" ")} `,
  }));

/** What wasn't sent goes back in the box, before what was written since. */
export function giveBack(box: DraftBox, { text, attachments }: Draft) {
  changeDraft(box, (now) => ({
    text: [text, now.text].filter(Boolean).join("\n\n"),
    attachments: [...attachments, ...now.attachments],
  }));
}
