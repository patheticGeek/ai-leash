import type {
  Attachment,
  Draft,
  DraftOf,
  HostMethods,
  HostTopics,
  NewWorktree,
  SavedDraft,
} from "../types/generated/host.ts";
import { HostCallError, type HostClient } from "./client.ts";

// What's in the message boxes. Typing never waits for the host: a draft is this
// device's own first, and goes to the host once typing pauses. Of two that were
// written on two devices, the one written last is there on both.
//
// A copy stays in the device's storage. It has what the host couldn't be given
// yet, also after the app was closed, and shows a draft before the host tells
// it.

/** How long typing has to pause before it's saved: writing to storage at every
 * key shows up as input lag in a long thread. */
export const DRAFT_SAVE_MS = 300;

/** What's in a message box. */
export interface DraftContent {
  readonly text: string;
  readonly attachments: readonly Attachment[];
  /** A new thread's: the worktree it's to have, made when it starts. */
  readonly newWorktree?: NewWorktree;
  /** Only its beginning is here (`Draft.isCut`), so it can't be changed. */
  readonly isCut?: boolean;
}

/** The part of a browser's `Storage` it needs. */
export interface DraftStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface DraftsOptions {
  host: Pick<HostClient<HostMethods, HostTopics>, "request" | "subscribe">;
  storage: DraftStorage;
  /** Of its keys in `storage`: each host's drafts have their own. */
  prefix: string;
  /** Runs something later, unless what this returns is called before. */
  schedule: (run: () => void, ms: number) => () => void;
}

/** One host's drafts. */
export interface Drafts {
  /** The same object until it changes. */
  read(of: DraftOf): DraftContent;
  /** Shown at once, saved a little later. */
  change(of: DraftOf, change: (draft: DraftContent) => DraftContent): void;
  subscribe(of: DraftOf, listener: () => void): () => void;
  /** Takes what's written on other devices too, until what this returns is
   * called. */
  follow(of: DraftOf): () => void;
  /** What's in one box goes on in another, unless that has a draft of its
   * own. */
  move(from: DraftOf, to: DraftOf): Promise<void>;
  /** Its thread is gone, on the host too. */
  forget(of: DraftOf): void;
  /** Saves it now, if the host couldn't be given it before. */
  retry(of: DraftOf): void;
  /** Saves now what would be a little later: the app may be about to close. */
  flush(): void;
  /** Gives the host what the last run couldn't. What was written in a thread
   * that's gone since goes too. */
  sync(): Promise<void>;
}

export const NO_DRAFT: DraftContent = { text: "", attachments: [] };

/** Nothing is written or attached. */
export const isEmptyDraft = ({ text, attachments }: DraftContent) =>
  !text && attachments.length === 0;

/** Nor is anything picked: there's nothing to keep. */
const isBlank = (draft: DraftContent) =>
  isEmptyDraft(draft) && !draft.newWorktree;

const isSameWorktree = (a?: NewWorktree, b?: NewWorktree) =>
  a?.branch === b?.branch && a?.base === b?.base;

const THREAD = "thread:";
const PROJECT = "project:";

/** Names a message box, the same however its `DraftOf` is written. */
export const draftKeyOf = ({ threadId, projectId = "" }: DraftOf): string =>
  threadId === undefined ? PROJECT + projectId : THREAD + threadId;

export function draftOfKey(key: string): DraftOf {
  if (key.startsWith(THREAD)) return { threadId: key.slice(THREAD.length) };
  const projectId = key.slice(PROJECT.length);
  return projectId ? { projectId } : {};
}

interface Entry {
  draft: DraftContent;
  /** When it was written; 0 for one nobody wrote yet. */
  updatedAtMs: number;
  /** The host doesn't have it yet. */
  isUnsaved: boolean;
}

interface Box {
  of: DraftOf;
  key: string;
  entry: Entry;
  listeners: Set<() => void>;
  followers: number;
  stop: (() => void) | null;
  /** Who waits for the host to say what it has; null once it did. */
  waiting: (() => void)[] | null;
  /** Calls off the next save. */
  cancel: (() => void) | null;
  /** It's on its way to the host: one at a time, so none overtakes another. */
  isSaving: boolean;
  /** What the host told meanwhile. */
  told: Draft | null;
}

const NOTHING: Entry = { draft: NO_DRAFT, updatedAtMs: 0, isUnsaved: false };

/** Hands over a draft an app kept its own way before. As old as can be: one
 * that's been written since wins. `sync` gives it to the host. */
export function importDraft(
  storage: DraftStorage,
  prefix: string,
  of: DraftOf,
  draft: DraftContent,
) {
  const key = prefix + draftKeyOf(of);
  if (isEmptyDraft(draft) || storage.getItem(key) !== null) return;
  const entry = { ...draft, updatedAtMs: 1, isUnsaved: true };
  storage.setItem(key, JSON.stringify(entry));
}

const idsOf = (attachments: readonly Attachment[]) =>
  attachments.map((a) => a.id);

/** Made once per host. */
export function createDrafts({
  host,
  storage,
  prefix,
  schedule,
}: DraftsOptions): Drafts {
  const boxes = new Map<string, Box>();

  function load(key: string): Entry {
    try {
      const stored = JSON.parse(storage.getItem(prefix + key) ?? "null");
      if (!stored) return NOTHING;
      const { text = "", attachments = [], isCut, updatedAtMs = 0 } = stored;
      const { newWorktree } = stored;
      const isUnsaved = stored.isUnsaved === true;
      const draft = { text, attachments, newWorktree, isCut };
      return { draft, updatedAtMs, isUnsaved };
    } catch {
      return NOTHING;
    }
  }

  function store({ key, entry }: Box) {
    const { draft, ...rest } = entry;
    try {
      if (isBlank(draft) && !rest.isUnsaved) {
        storage.removeItem(prefix + key);
      } else {
        const copy = JSON.stringify({ ...draft, ...rest });
        storage.setItem(prefix + key, copy);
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
      of: draftOfKey(key),
      key,
      entry: load(key),
      listeners: new Set(),
      followers: 0,
      stop: null,
      waiting: [],
      cancel: null,
      isSaving: false,
      told: null,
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

  /** What the host has is there now. */
  function adopt(box: Box, saved: Draft) {
    const { text, attachments = [], updatedAtMs, isCut } = saved;
    const { newWorktree } = saved;
    const { draft } = box.entry;
    const isSame =
      draft.text === text &&
      draft.isCut === isCut &&
      isSameWorktree(draft.newWorktree, newWorktree) &&
      idsOf(draft.attachments).join() === idsOf(attachments).join();
    show(box, {
      draft: isSame ? draft : { text, attachments, newWorktree, isCut },
      updatedAtMs,
      isUnsaved: false,
    });
    store(box);
  }

  /** The host told what it has. */
  function hear(box: Box, saved: Draft) {
    if (box.isSaving) {
      box.told = saved;
      return;
    }
    const { isUnsaved, updatedAtMs } = box.entry;
    // Later than that, it's what the host is to have.
    if (isUnsaved && updatedAtMs > saved.updatedAtMs) retry(box);
    else adopt(box, saved);
  }

  /** Rejects if the host can't be given it. It stays here then. */
  async function save(box: Box): Promise<void> {
    const { entry } = box;
    if (!entry.isUnsaved || box.isSaving) return;
    box.isSaving = true;
    const { text, attachments, newWorktree } = entry.draft;
    const { updatedAtMs } = entry;
    let answer: SavedDraft | undefined;
    let refused: unknown;
    try {
      const ids = idsOf(attachments);
      const written = { text, attachments: ids, newWorktree, updatedAtMs };
      answer = await host.request("drafts.save", { ...box.of, ...written });
    } catch (error) {
      refused = error;
    }
    box.isSaving = false;
    const { told } = box;
    box.told = null;
    const saved = answer?.draft;
    if (box.entry !== entry) {
      // Written on meanwhile, which is later than what the host has.
      const after = Math.max(
        box.entry.updatedAtMs,
        (saved?.updatedAtMs ?? 0) + 1,
      );
      if (box.entry.isUnsaved) box.entry = { ...box.entry, updatedAtMs: after };
      if (!box.cancel) return save(box);
    } else if (saved) adopt(box, saved);
    if (told && told.updatedAtMs > box.entry.updatedAtMs) hear(box, told);
    if (refused !== undefined) throw refused;
  }

  // Refused, or out of reach: it stays here until the host tells again, the next
  // change, or the next `sync`.
  function retry(box: Box) {
    if (!box.cancel) save(box).catch(() => {});
  }

  function saveNow(box: Box) {
    box.cancel?.();
    box.cancel = null;
    store(box);
    retry(box);
  }

  function put(box: Box, draft: DraftContent) {
    const updatedAtMs = Math.max(Date.now(), box.entry.updatedAtMs + 1);
    show(box, { draft, updatedAtMs, isUnsaved: true });
    box.cancel?.();
    box.cancel = schedule(() => saveNow(box), DRAFT_SAVE_MS);
  }

  function forget(box: Box) {
    box.cancel?.();
    box.cancel = null;
    show(box, NOTHING);
    store(box);
  }

  function follow(box: Box): () => void {
    const onTold = () => {
      const waiting = box.waiting ?? [];
      box.waiting = null;
      for (const go of waiting) go();
    };
    box.followers += 1;
    box.stop ??= host.subscribe("draft", box.of, {
      onState: ({ draft = { text: "", updatedAtMs: 0 } }) => {
        hear(box, draft);
        onTold();
      },
      onEvents: (events) => {
        for (const event of events) {
          if (event.type === "changed") hear(box, event.draft);
        }
      },
      // What's here is what there is.
      onError: onTold,
    });
    let isOver = false;
    return () => {
      if (isOver) return;
      isOver = true;
      box.followers -= 1;
      if (box.followers > 0) return;
      box.stop?.();
      box.stop = null;
      box.waiting ??= [];
    };
  }

  return {
    read: (of) => boxOf(of).entry.draft,
    change: (of, change) => {
      const box = boxOf(of);
      const { draft } = box.entry;
      const next = change(draft);
      if (next !== draft && !draft.isCut) put(box, next);
    },
    subscribe: (of, listener) => {
      const { listeners } = boxOf(of);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    follow: (of) => follow(boxOf(of)),
    move: async (from, to) => {
      const [source, target] = [boxOf(from), boxOf(to)];
      if (source === target || isEmptyDraft(source.entry.draft)) return;
      // It may have one that isn't here yet.
      const stop = follow(target);
      const { waiting } = target;
      if (waiting) await new Promise<void>((go) => waiting.push(go));
      stop();
      const { draft } = source.entry;
      if (isEmptyDraft(draft) || !isEmptyDraft(target.entry.draft)) return;
      // A worktree is one project's: each box keeps the one picked for it.
      const { newWorktree } = target.entry.draft;
      put(target, { ...draft, newWorktree });
      put(source, { ...NO_DRAFT, newWorktree: draft.newWorktree });
    },
    forget: (of) => forget(boxOf(of)),
    retry: (of) => retry(boxOf(of)),
    flush: () => {
      for (const box of boxes.values()) if (box.cancel) saveNow(box);
    },
    sync: async () => {
      const names = Array.from({ length: storage.length }, (_, i) =>
        storage.key(i),
      );
      const kept = names.flatMap((name) =>
        name?.startsWith(prefix)
          ? [boxOf(draftOfKey(name.slice(prefix.length)))]
          : [],
      );
      await Promise.all(
        kept.map(async (box) => {
          if (box.cancel) return;
          try {
            await save(box);
          } catch (error) {
            const code = error instanceof HostCallError && error.code;
            if (code === "not_found" && !box.cancel) forget(box);
          }
        }),
      );
    },
  };
}
