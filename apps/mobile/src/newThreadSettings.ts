import { type Drafts, isEmptyDraft, NO_DRAFT } from "@ai-leash/client/drafts";
import type { ComposePick } from "@ai-leash/core/remote";
import type { CheckoutPick } from "@ai-leash/ui/mobile";
import { useMemo, useSyncExternalStore } from "react";
import { parseStored, store, storedKey, subscribeStored } from "./stored";

// What's picked for each computer's next thread, kept for as long as the draft
// of its message (`drafts.ts`): the computer hears of it only when the thread
// starts.

export interface NewThreadSettings {
  /** Null for no project; left out, the last one used. */
  projectId?: string | null;
  checkout: CheckoutPick;
  /** Only what the user picked: the rest is the computer's to say. */
  picks: ComposePick;
  /** It was sent as this thread, and no answer came yet. `what`: all that was
   * sent, since something else is another thread. */
  sent?: {
    threadId: string;
    projectId: string | null;
    text: string;
    what: string;
  };
}

const NOTHING: NewThreadSettings = { checkout: { kind: "main" }, picks: {} };

const settingsKey = (computerId: string) =>
  storedKey(computerId, "new settings");
const lastProjectKey = (computerId: string) =>
  storedKey(computerId, "last project");

const readSettings = (computerId: string) =>
  parseStored(localStorage.getItem(settingsKey(computerId)), NOTHING);

const readLastProject = (stored: string | null) =>
  parseStored<{ projectId?: string }>(stored, {}).projectId;

/** The project it's for as far as the phone knows: undefined leaves it to the
 * computer. */
export function nextProjectId(computerId: string): string | null | undefined {
  const { projectId } = readSettings(computerId);
  if (projectId !== undefined) return projectId;
  return readLastProject(localStorage.getItem(lastProjectKey(computerId)));
}

export function changeNewThread(
  computerId: string,
  changes: Partial<NewThreadSettings>,
) {
  store(settingsKey(computerId), { ...readSettings(computerId), ...changes });
}

/** For threads to come: the user looks at one of its threads. */
export function rememberProject(computerId: string, projectId: string) {
  store(lastProjectKey(computerId), { projectId });
}

/** The user is about to write one, in `projectId` if they said so. What they
 * left unsent is still there, with what they had picked for it. */
export function prepareNewThread(
  drafts: Drafts,
  computerId: string,
  projectId?: string,
) {
  const left = { projectId: nextProjectId(computerId) ?? null };
  if (isEmptyDraft(drafts.read(left))) store(settingsKey(computerId), null);
  if (projectId !== undefined) pickProject(computerId, projectId);
}

/** A checkout is one project's. */
export function pickProject(computerId: string, projectId: string | null) {
  if (readSettings(computerId).projectId === projectId) return;
  changeNewThread(computerId, { projectId, checkout: NOTHING.checkout });
}

/** The one sent as `threadId` is there: the next one starts from nothing, or
 * from what was written since. Told twice, it's the same. */
export function finishNewThread(
  drafts: Drafts,
  computerId: string,
  threadId: string,
) {
  const { sent } = readSettings(computerId);
  if (sent?.threadId !== threadId) return;
  store(settingsKey(computerId), null);
  drafts.change({ projectId: sent.projectId ?? null }, (draft) =>
    draft.text === sent.text ? NO_DRAFT : draft,
  );
}

export function useNewThreadSettings(computerId: string) {
  const stored = useSyncExternalStore(subscribeStored, () =>
    localStorage.getItem(settingsKey(computerId)),
  );
  const last = useSyncExternalStore(subscribeStored, () =>
    localStorage.getItem(lastProjectKey(computerId)),
  );
  return useMemo(
    () => ({
      settings: parseStored(stored, NOTHING),
      lastProjectId: readLastProject(last) ?? null,
    }),
    [stored, last],
  );
}
