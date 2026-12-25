import type {
  Draft,
  DraftOf,
  DraftsApi,
  HostSubscription,
  SavedDraft,
} from "@ai-leash/core/host";

// Typing never waits for the host: a draft is this device's own first, and goes
// to the host once typing pauses. Of two that were written on two devices, the
// one written last is there on both.
//
// A copy stays in the device's storage. It has what the host couldn't be given
// yet, also after the app was closed, and shows a draft before the host answers.

/** How long typing has to pause before it's saved: writing to storage at every
 * key shows up as input lag in a long thread. */
export const DRAFT_SAVE_MS = 300;

/** `localStorage`. */
export type DraftStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem" | "key" | "length"
>;

/** One host's drafts. */
export interface Drafts {
  /** The same object until it changes. */
  read: (of: DraftOf) => Draft;
  /** Shown at once, saved a little later. */
  change: (of: DraftOf, change: (draft: Draft) => Draft) => void;
  subscribe: (of: DraftOf, listener: () => void) => () => void;
  /** Takes what's written on other devices too, until it's closed. */
  follow: (of: DraftOf) => () => void;
  /** What's in one box goes on in another, unless that has a draft of its
   * own. */
  move: (from: DraftOf, to: DraftOf) => Promise<void>;
  /** Its thread is gone, on the host too. */
  forget: (of: DraftOf) => void;
  /** Saves now what would be a little later: the app may be about to close. */
  flush: () => void;
  /** Gives the host what it couldn't be given so far. */
  sync: () => void;
}

export const NO_DRAFT: Draft = { text: "", attachments: [] };

export const isEmptyDraft = ({ text, attachments }: Draft) =>
  !text && attachments.length === 0;

const THREAD = "thread:";
const PROJECT = "project:";

export const draftKeyOf = (of: DraftOf): string =>
  "threadId" in of ? THREAD + of.threadId : PROJECT + (of.projectId ?? "");

export const draftOfKey = (key: string): DraftOf =>
  key.startsWith(THREAD)
    ? { threadId: key.slice(THREAD.length) }
    : { projectId: key.slice(PROJECT.length) || null };

interface Entry {
  draft: Draft;
  /** When it was written; 0 for one nobody wrote yet. */
  updatedAt: number;
  /** The host doesn't have it yet. */
  isUnsaved: boolean;
}

interface Box {
  of: DraftOf;
  key: string;
  entry: Entry;
  listeners: Set<() => void>;
  followers: number;
  subscription: HostSubscription | null;
  timer: ReturnType<typeof setTimeout> | null;
  /** It's on its way to the host: one at a time, so none overtakes another. */
  isSaving: boolean;
  /** How often it was. What the host said before the last time is old. */
  saves: number;
  /** Of the last draft the host told of. Told while one is saved, it's looked
   * at after. */
  toldAt: number;
}

const NOTHING: Entry = { draft: NO_DRAFT, updatedAt: 0, isUnsaved: false };

/** Hands over a draft an app kept its own way before. As old as can be: one
 * that's been written since wins. `sync` gives it to the host. */
export function importDraft(
  storage: DraftStorage,
  prefix: string,
  of: DraftOf,
  draft: Draft,
) {
  const key = prefix + draftKeyOf(of);
  if (isEmptyDraft(draft) || storage.getItem(key) !== null) return;
  storage.setItem(
    key,
    JSON.stringify({ ...draft, updatedAt: 1, isUnsaved: true }),
  );
}

/** Made once per host. `prefix`: of its keys in `storage`, which is asked for
 * when it's needed. */
export function createDrafts(
  host: DraftsApi,
  storage: () => DraftStorage,
  prefix: string,
): Drafts {
  const boxes = new Map<string, Box>();

  function load(key: string): Entry {
    try {
      const stored = JSON.parse(storage().getItem(prefix + key) ?? "null");
      if (!stored) return NOTHING;
      const { text = "", attachments = [], updatedAt = 0 } = stored;
      const isUnsaved = stored.isUnsaved === true;
      return { draft: { text, attachments }, updatedAt, isUnsaved };
    } catch {
      return NOTHING;
    }
  }

  function store({ key, entry }: Box) {
    const { draft, updatedAt, isUnsaved } = entry;
    try {
      if (isEmptyDraft(draft) && !isUnsaved) storage().removeItem(prefix + key);
      else {
        const copy = { ...draft, updatedAt, isUnsaved };
        storage().setItem(prefix + key, JSON.stringify(copy));
      }
    } catch {
      // It's full, or there's none. The host has it soon.
    }
  }

  function boxOf(of: DraftOf): Box {
    const key = draftKeyOf(of);
    const known = boxes.get(key);
    if (known) return known;
    const box: Box = {
      of,
      key,
      entry: load(key),
      listeners: new Set(),
      followers: 0,
      subscription: null,
      timer: null,
      isSaving: false,
      saves: 0,
      toldAt: 0,
    };
    boxes.set(key, box);
    return box;
  }

  function show(box: Box, entry: Entry) {
    const isSame = box.entry.draft === entry.draft;
    box.entry = entry;
    if (isSame) return;
    for (const listener of box.listeners) listener();
  }

  /** What the host has. */
  function adopt(box: Box, { text, attachments, updatedAt }: SavedDraft) {
    const { draft } = box.entry;
    const isSame =
      draft.text === text &&
      draft.attachments.map((a) => a.id).join() ===
        attachments.map((a) => a.id).join();
    show(box, {
      draft: isSame ? draft : { text, attachments },
      updatedAt,
      isUnsaved: false,
    });
    store(box);
  }

  async function reload(box: Box): Promise<void> {
    if (box.isSaving) {
      box.toldAt = Number.POSITIVE_INFINITY;
      return;
    }
    const { saves } = box;
    const saved = await host.get(box.of);
    if (box.isSaving || box.saves !== saves) return reload(box);
    const { isUnsaved, updatedAt } = box.entry;
    // Later than that, it's what the host is to have.
    if (!isUnsaved || updatedAt <= (saved?.updatedAt ?? 0)) {
      adopt(box, saved ?? { ...NO_DRAFT, updatedAt: 0 });
    } else if (!box.timer) await save(box);
  }

  async function save(box: Box) {
    const { entry } = box;
    if (!entry.isUnsaved || box.isSaving) return;
    box.isSaving = true;
    let saved: SavedDraft | null = null;
    try {
      const { updatedAt } = entry;
      saved = await host.set(box.of, { ...entry.draft, updatedAt });
    } catch {
      // Out of reach, or it doesn't keep drafts: it stays here until `sync`, or
      // the next change.
    }
    box.isSaving = false;
    box.saves += 1;
    if (!saved) return;
    if (box.entry === entry) adopt(box, saved);
    else {
      // Written on meanwhile, which is later than what the host has.
      const updatedAt = Math.max(box.entry.updatedAt, saved.updatedAt + 1);
      box.entry = { ...box.entry, updatedAt };
      if (!box.timer) return save(box);
    }
    if (box.toldAt > box.entry.updatedAt) again(box);
  }

  function again(box: Box) {
    box.toldAt = 0;
    // Out of reach: `onMissed` once it isn't.
    reload(box).catch(() => {});
  }

  function saveNow(box: Box) {
    if (box.timer) clearTimeout(box.timer);
    box.timer = null;
    store(box);
    void save(box);
  }

  function put(box: Box, draft: Draft) {
    const updatedAt = Math.max(Date.now(), box.entry.updatedAt + 1);
    show(box, { draft, updatedAt, isUnsaved: true });
    if (box.timer) clearTimeout(box.timer);
    box.timer = setTimeout(() => saveNow(box), DRAFT_SAVE_MS);
  }

  return {
    read: (of) => boxOf(of).entry.draft,
    change: (of, change) => {
      const box = boxOf(of);
      const next = change(box.entry.draft);
      if (next !== box.entry.draft) put(box, next);
    },
    subscribe: (of, listener) => {
      const { listeners } = boxOf(of);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    follow: (of) => {
      const box = boxOf(of);
      box.followers += 1;
      if (!box.subscription) {
        const readAgain = () => again(box);
        box.subscription = host.subscribe(
          of,
          (updatedAt) => {
            box.toldAt = updatedAt;
            // Not one that was written here.
            if (!box.isSaving && updatedAt > box.entry.updatedAt) again(box);
          },
          readAgain,
        );
        // One that won't say what changes may still have it.
        box.subscription.ready.then(readAgain, readAgain);
      }
      return () => {
        box.followers -= 1;
        if (box.followers > 0) return;
        box.subscription?.close();
        box.subscription = null;
      };
    },
    move: async (from, to) => {
      const [source, target] = [boxOf(from), boxOf(to)];
      if (source === target || isEmptyDraft(source.entry.draft)) return;
      // It may have one that isn't here yet. Out of reach, it can't be known.
      await reload(target).catch(() => {});
      const { draft } = source.entry;
      if (isEmptyDraft(draft) || !isEmptyDraft(target.entry.draft)) return;
      put(target, draft);
      put(source, NO_DRAFT);
    },
    forget: (of) => {
      const box = boxOf(of);
      if (box.timer) clearTimeout(box.timer);
      box.timer = null;
      show(box, NOTHING);
      store(box);
    },
    flush: () => {
      for (const box of boxes.values()) if (box.timer) saveNow(box);
    },
    sync: () => {
      const kept = storage();
      const stored = Array.from({ length: kept.length }, (_, i) => kept.key(i));
      for (const name of stored) {
        if (!name?.startsWith(prefix)) continue;
        const box = boxOf(draftOfKey(name.slice(prefix.length)));
        if (!box.timer) void save(box);
      }
    },
  };
}
