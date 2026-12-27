import { type Drafts, isEmptyDraft, NO_DRAFT } from "@ai-leash/core/host";
import type { DraftOf, ThreadPick } from "@ai-leash/core/types";
import type { CheckoutPick } from "@ai-leash/ui/mobile";
import { useMemo, useSyncExternalStore } from "react";

// What's picked for each computer's next thread. What's written for it is the
// computer's (`drafts.ts`), one draft per project; of this it hears only when
// the thread starts, so it's in the phone's storage: Android ends the page
// whenever it likes.

export interface NewThreadSettings {
  /** Null for no project; left out, the last one used. */
  projectId?: string | null;
  /** One there is. A new worktree is kept with the draft, on the computer. */
  checkout: Exclude<CheckoutPick, { kind: "new" }>;
  /** Only what the user picked: the rest is the computer's to say. */
  picks: ThreadPick;
  /** It was sent as this thread, and no answer came yet. `what`: all that was
   * sent, since something else is another thread. */
  sent?: { threadId: string; text: string; what: string };
}

const NOTHING: NewThreadSettings = { checkout: { kind: "main" }, picks: {} };

const settingsKey = (computerId: string) => `new-thread ${computerId}`;
const lastProjectKey = (computerId: string) => `last-project ${computerId}`;

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function store(key: string, value: string | null) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
  for (const listener of listeners) listener();
}

function parse(stored: string | null): NewThreadSettings {
  try {
    return { ...NOTHING, ...JSON.parse(stored ?? "{}") };
  } catch {
    return NOTHING;
  }
}

const read = (computerId: string) =>
  parse(localStorage.getItem(settingsKey(computerId)));

/** Whose draft it is, as the desktop's: each project's next thread has one. */
export const newThreadDraft = (
  projectId: string | null | undefined,
): DraftOf => (projectId ? { projectId } : {});

export function changeNewThread(
  computerId: string,
  changes: Partial<NewThreadSettings>,
) {
  const next = { ...read(computerId), ...changes };
  store(settingsKey(computerId), JSON.stringify(next));
}

/** What the next new thread is for, if anyone said: what was picked for it, or
 * the project looked at last. */
export function nextProjectId(computerId: string): string | null | undefined {
  const { projectId } = read(computerId);
  if (projectId !== undefined) return projectId;
  return localStorage.getItem(lastProjectKey(computerId)) ?? undefined;
}

/** For threads to come: the user looks at one of its threads. */
export const rememberProject = (computerId: string, projectId: string) =>
  store(lastProjectKey(computerId), projectId);

/** Where the next thread of `projectId` is to work. A new worktree is made when
 * it starts: the computer keeps the choice with the draft, so the desktop shows
 * it too. */
export function pickCheckout(
  computerId: string,
  drafts: Drafts,
  projectId: string | null,
  pick: CheckoutPick,
) {
  const checkout = pick.kind === "new" ? NOTHING.checkout : pick;
  changeNewThread(computerId, { projectId, checkout });
  const newWorktree =
    pick.kind === "new"
      ? { branch: pick.branch, base: pick.base ?? undefined }
      : undefined;
  drafts.change(newThreadDraft(projectId), (draft) =>
    draft.newWorktree === newWorktree ? draft : { ...draft, newWorktree },
  );
}

/** The user is about to write one, in `projectId` if they said so. What they
 * left unsent is still there, with what they had picked for it. */
export function prepareNewThread(
  computerId: string,
  drafts: Drafts,
  projectId?: string,
) {
  const was = read(computerId);
  const left = drafts.read(newThreadDraft(was.projectId));
  const isLeft =
    was.projectId !== undefined &&
    (!isEmptyDraft(left) || left.newWorktree !== undefined);
  if (isLeft && (projectId ?? was.projectId) === was.projectId) return;
  store(settingsKey(computerId), null);
  if (projectId !== undefined) changeNewThread(computerId, { projectId });
}

/** The one sent as `threadId` is there: the next one starts from nothing, or
 * from what was written since. Told twice, it's the same. */
export function finishNewThread(
  computerId: string,
  drafts: Drafts,
  threadId: string,
) {
  const { sent, projectId } = read(computerId);
  if (sent?.threadId !== threadId) return;
  store(settingsKey(computerId), null);
  // The thread has the worktree now, whatever was written since.
  drafts.change(newThreadDraft(projectId), (draft) => {
    if (draft.text === sent.text) return NO_DRAFT;
    return draft.newWorktree ? { ...draft, newWorktree: undefined } : draft;
  });
}

/** Of a computer that's removed. */
export function forgetNewThread(computerId: string) {
  store(settingsKey(computerId), null);
  store(lastProjectKey(computerId), null);
}

export function useNewThreadSettings(computerId: string) {
  const stored = useSyncExternalStore(subscribe, () =>
    localStorage.getItem(settingsKey(computerId)),
  );
  const lastProjectId = useSyncExternalStore(subscribe, () =>
    localStorage.getItem(lastProjectKey(computerId)),
  );
  const settings = useMemo(() => parse(stored), [stored]);
  return { settings, lastProjectId };
}
