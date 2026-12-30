import {
  createDrafts,
  type Drafts,
  type DraftsOptions,
  draftOfKey,
} from "@ai-leash/core/host";
import type { DraftOf } from "@ai-leash/core/types";
import { newId } from "./newId";

// What's written in a computer's message boxes and isn't sent yet. The computer
// keeps it, for its own window too; the phone has a copy until it's saved there,
// in storage, as Android ends the page whenever it likes.

const prefixOf = (computerId: string) => `draft ${computerId} `;
const idPrefixOf = (computerId: string) => `message ${computerId} `;

/** One computer's. Made once for the page. */
export function createComputerDrafts(
  host: DraftsOptions["host"],
  computerId: string,
): Drafts {
  const drafts = createDrafts({
    host,
    storage: localStorage,
    prefix: prefixOf(computerId),
    schedule: (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
  });
  // Android may not say more than this before it ends the page.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) drafts.flush();
  });
  return drafts;
}

/** The ids of the messages a computer may not have got: one sent again
 * unchanged, as after an answer that got lost, is still one message there. Kept
 * in storage, like what's written. */
export interface MessageIds {
  /** The id `message` to thread `threadId` goes by. */
  of(threadId: string, message: unknown): string;
  /** The computer has it, or it was changed. */
  forget(threadId: string): void;
}

export function createMessageIds(computerId: string): MessageIds {
  const keyOf = (threadId: string) => `${idPrefixOf(computerId)}${threadId}`;
  return {
    of(threadId, message) {
      const what = JSON.stringify(message);
      const kept = localStorage.getItem(keyOf(threadId));
      const before: { id: string; what: string } | null =
        kept === null ? null : JSON.parse(kept);
      if (before?.what === what) return before.id;
      const id = newId();
      localStorage.setItem(keyOf(threadId), JSON.stringify({ id, what }));
      return id;
    },
    forget: (threadId) => localStorage.removeItem(keyOf(threadId)),
  };
}

/** Of a computer that's removed. It keeps its own. */
export function forgetDrafts(drafts: Drafts, computerId: string) {
  const prefix = prefixOf(computerId);
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(idPrefixOf(computerId))) localStorage.removeItem(key);
    else if (key.startsWith(prefix)) {
      drafts.forget(draftOfKey(key.slice(prefix.length)));
    }
  }
}

/** Adds `token` to the end of what's written in a message box. */
export function mentionInDraft(drafts: Drafts, of: DraftOf, token: string) {
  drafts.change(of, (draft) => ({
    ...draft,
    text: `${[draft.text.trimEnd(), token].filter(Boolean).join(" ")} `,
  }));
}
