import type { ComposePick } from "@ai-leash/core/remote";
import type { CheckoutPick } from "@ai-leash/ui/mobile";
import { useMemo, useSyncExternalStore } from "react";
import {
  changeDraft,
  draftKey,
  isEmptyDraft,
  readDraft,
  storeDraft,
  subscribeDrafts,
} from "./drafts";

// What's picked for each computer's next thread, kept beside the draft of its
// message (`drafts.ts`) and for as long: the computer hears of it only when the
// thread starts.

export interface NewThreadSettings {
  /** Null for no project; left out, the last one used. */
  projectId?: string | null;
  checkout: CheckoutPick;
  /** Only what the user picked: the rest is the computer's to say. */
  picks: ComposePick;
  /** It was sent as this thread, and no answer came yet. `what`: all that was
   * sent, since something else is another thread. */
  sent?: { threadId: string; text: string; what: string };
}

const NOTHING: NewThreadSettings = { checkout: { kind: "main" }, picks: {} };

// No thread has these for its id.
export const newThreadKey = (computerId: string) => draftKey(computerId, "new");
const settingsKey = (computerId: string) =>
  draftKey(computerId, "new settings");
const lastProjectKey = (computerId: string) =>
  draftKey(computerId, "last project");

function parse<T extends object>(stored: string | null, otherwise: T): T {
  try {
    return { ...otherwise, ...JSON.parse(stored ?? "{}") };
  } catch {
    return otherwise;
  }
}

export function changeNewThread(
  computerId: string,
  changes: Partial<NewThreadSettings>,
) {
  const key = settingsKey(computerId);
  const was = parse(localStorage.getItem(key), NOTHING);
  storeDraft(key, { ...was, ...changes });
}

/** For threads to come: the user looks at one of its threads. */
export function rememberProject(computerId: string, projectId: string) {
  storeDraft(lastProjectKey(computerId), { projectId });
}

/** The user is about to write one, in `projectId` if they said so. What they
 * left unsent is still there, with what they had picked for it. */
export function prepareNewThread(computerId: string, projectId?: string) {
  if (isEmptyDraft(readDraft(newThreadKey(computerId)))) {
    storeDraft(settingsKey(computerId), null);
  }
  if (projectId !== undefined) pickProject(computerId, projectId);
}

/** A checkout is one project's. */
export function pickProject(computerId: string, projectId: string | null) {
  const was = parse(localStorage.getItem(settingsKey(computerId)), NOTHING);
  if (was.projectId === projectId) return;
  changeNewThread(computerId, { projectId, checkout: NOTHING.checkout });
}

/** The one sent as `threadId` is there: the next one starts from nothing, or
 * from what was written since. Told twice, it's the same. */
export function finishNewThread(computerId: string, threadId: string) {
  const key = settingsKey(computerId);
  const { sent } = parse(localStorage.getItem(key), NOTHING);
  if (sent?.threadId !== threadId) return;
  storeDraft(key, null);
  changeDraft(newThreadKey(computerId), (draft) =>
    draft.text === sent.text ? { text: "", attachments: [] } : draft,
  );
}

export function useNewThreadSettings(computerId: string) {
  const stored = useSyncExternalStore(subscribeDrafts, () =>
    localStorage.getItem(settingsKey(computerId)),
  );
  const last = useSyncExternalStore(subscribeDrafts, () =>
    localStorage.getItem(lastProjectKey(computerId)),
  );
  return useMemo(
    () => ({
      settings: parse(stored, NOTHING),
      lastProjectId: parse<{ projectId?: string }>(last, {}).projectId ?? null,
    }),
    [stored, last],
  );
}
