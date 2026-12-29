import type { CheckoutRef } from "@ai-leash/core/types";
import { mediaTypeFor } from "@ai-leash/core/workspace";
import type { StateCreator, StoreApi } from "zustand";
import {
  checkoutOfDraft,
  checkoutOfThread,
  type ShownCheckout,
} from "../data/checkouts";
import { drafts } from "../data/drafts";
import { readText } from "../data/files";
import { addProject } from "../data/projects";
import { getThread } from "../data/threads";
import { reopenFilePage } from "../lib/browserPages";
import { pathIn } from "../lib/checkoutPaths";
import { host } from "../lib/host";
import { LS_KEYS } from "../lib/localStorageKeys";
import {
  baseName,
  isSameOrUnder,
  parentDir,
  rebasePath,
} from "../lib/rebasePath";
import type { AppStore } from "./index";
import { localStorageJson } from "./localStorageJson";
import {
  opensAsPage,
  pageTabFromStart,
  panelTabIdFor,
  type WorkspaceTab,
} from "./panelSlice";

// What a file tab holds: text for the editor, or a file it shows another
// way — an image or PDF in a viewer (`MediaFileTab`, which reads the bytes
// itself) or a binary file it doesn't open (`fileKinds.ts` in `@ai-leash/core/workspace`).
export type OpenFileKind = "text" | "media" | "binary";

interface OpenFile {
  path: string;
  name: string;
  kind: OpenFileKind;
  // Empty unless `kind` is "text".
  content: string;
  dirty: boolean;
  // Bumped when the file changes on disk, for a viewer that reads the file
  // itself to read it again.
  version: number;
  // Of a text file, as the host last had it: its path in the checkout, and the
  // version `content` was read from or saved as (`FileText`).
  hostPath?: string;
  hostVersion?: string;
  // It was written while it was read (`ReadText`): it's read again once anything
  // happens in the checkout.
  isStale?: boolean;
  // The version a save found there instead, so that it wasn't saved: the user
  // is to say which of the two it is.
  otherVersion?: string;
  // Gone from disk while it had unsaved edits: the tab stays, marked.
  deleted?: boolean;
  // The checkout it's from, once its thread moved to another one while it had
  // unsaved edits.
  checkout?: CheckoutRef;
}

/** Reads a file for a tab: its text, or what kind of non-text file it is.
 * Throws when it can't be read at all (gone, outside the checkout). */
export async function readOpenFile(
  checkout: CheckoutRef,
  path: string,
  name: string,
): Promise<OpenFile> {
  const file = { path, name, content: "", dirty: false, version: 0 };
  if (mediaTypeFor(path)) return { ...file, kind: "media" };
  const read = await readText(checkout, path);
  if (read === null) return { ...file, kind: "binary" };
  return {
    ...file,
    kind: "text",
    content: read.text,
    hostPath: read.path,
    hostVersion: read.version,
    isStale: read.isStale,
  };
}

/** The checkout on screen, as `useActiveCheckout` has it. */
export function shownCheckout({
  activeThreadId,
  draft,
}: Pick<AppStore, "activeThreadId" | "draft">): ShownCheckout | null {
  const thread = activeThreadId ? getThread(activeThreadId) : undefined;
  if (thread) return checkoutOfThread(thread);
  const checkout = draft && checkoutOfDraft(draft);
  const projectId = checkout?.ref.projectId;
  // With a new worktree still to be made, it's the project's own folder.
  return draft && projectId && drafts.read({ projectId }).newWorktree
    ? checkoutOfDraft({ ...draft, worktreePath: null })
    : checkout;
}

type Store = Pick<StoreApi<AppStore>, "getState" | "setState">;

function changeFile(
  { setState }: Store,
  path: string,
  change: (file: OpenFile) => OpenFile,
): void {
  setState((s) => ({
    openFiles: s.openFiles.map((f) => (f.path === path ? change(f) : f)),
  }));
}

// The saves that go on, by path. One waits for the one before it, whose version
// of the file it goes on from.
const saving = new Map<string, Promise<void>>();

async function save(
  store: Store,
  path: string,
  isOverwriting: boolean,
): Promise<void> {
  const file = store.getState().openFiles.find((f) => f.path === path);
  const checkout = file?.checkout ?? shownCheckout(store.getState())?.ref;
  if (!file || !checkout) return;
  const { content, hostVersion, otherVersion, deleted } = file;
  const version = isOverwriting ? otherVersion : hostVersion;
  const saved = await host.request("files.write", {
    checkout,
    path,
    text: content,
    version: deleted ? undefined : version,
  });
  if (saved.type === "written") {
    changeFile(store, path, (f) => ({
      ...f,
      // What was typed meanwhile isn't saved.
      dirty: f.content !== content,
      hostVersion: saved.version,
      isStale: undefined,
      otherVersion: undefined,
      deleted: false,
    }));
  } else if (saved.type === "changed") {
    changeFile(store, path, (f) => ({
      ...f,
      otherVersion: saved.version,
      deleted: saved.version === undefined,
    }));
  }
}

async function readAgain(
  store: Store,
  checkoutPath: string,
  path: string,
): Promise<void> {
  const { openFiles, activeThreadId } = store.getState();
  const checkout = shownCheckout(store.getState());
  const file = openFiles.find((f) => f.path === path);
  if (checkout?.path !== checkoutPath || !file || file.dirty) return;
  if (file.checkout) return;
  let fresh: OpenFile;
  try {
    fresh = await readOpenFile(checkout.ref, path, file.name);
  } catch {
    // Deleted or unreadable: keep what's open.
    return;
  }
  // Still the same thread.
  if (store.getState().activeThreadId !== activeThreadId) return;
  changeFile(store, path, (f) => {
    // Typed into or saved meanwhile.
    if (f.dirty || f.hostVersion !== file.hostVersion) return f;
    // A viewer re-reads the file itself; there's no telling from here whether
    // its bytes changed.
    const isSame =
      fresh.kind !== "media" &&
      f.kind === fresh.kind &&
      f.content === fresh.content;
    return { ...fresh, version: isSame ? f.version : f.version + 1 };
  });
}

// The files that are read again, by path, and whether that's to be done once
// more: something happened to it while it was read.
const reloading = new Map<string, { isDue: boolean }>();

// One read at a time, however often it's written.
async function reload(
  store: Store,
  checkoutPath: string,
  path: string,
): Promise<void> {
  const running = reloading.get(path);
  if (running) {
    running.isDue = true;
    return;
  }
  const run = { isDue: false };
  reloading.set(path, run);
  try {
    do {
      run.isDue = false;
      await readAgain(store, checkoutPath, path);
    } while (run.isDue);
  } finally {
    reloading.delete(path);
  }
}

export interface ProjectSlice {
  projectRoot: string | null;
  // Stable project UUID for `projectRoot` (`Project.id`) — set alongside it
  // by `threadSlice.ts`'s `openThread`/`startNewThread`.
  // Distinct from the path itself so debug tooling (the top bar's id display)
  // can show a real identity that survives the project folder being moved
  // or renamed on disk.
  projectId: string | null;
  openFiles: OpenFile[];
  activePath: string | null;
  // Onboards a brand new project folder (the "Add project" flow:
  // `pickAndAddProject`, from the nav panel, the new-thread project picker and
  // `NoProjectState`'s CTA) and starts a
  // fresh thread for it — see `threadSlice.startNewThread`.
  addProject: (dir: string) => Promise<void>;
  // Opens a file as one (the Files tab, a mention, a link…): an `.html` file
  // as its page, unless Settings > Files says Source or `lines` are asked for,
  // which only the editor shows; anything else in `openInEditor`.
  openFile: (path: string, name: string, lines?: Lines) => Promise<void>;
  // In a file tab, whatever it is. `lines`: also scroll to and select those
  // lines (1-based, inclusive) — an inline `@path:12-18` badge's click.
  // `FileEditorTab` picks it up from `revealLines` and clears it.
  openInEditor: (path: string, name: string, lines?: Lines) => Promise<void>;
  revealLines: { path: string; startLine: number; endLine: number } | null;
  clearRevealLines: () => void;
  // A Markdown file's Preview/Source switch in its editor tab, by path —
  // here rather than in the tab, which unmounts whenever another tab is
  // picked. No entry: `defaultFileViewMode`. Revealing lines switches to
  // Source.
  fileViewModes: Record<string, FileViewMode>;
  // The switch the user last picked, kept across runs: how a Markdown file
  // opens when it has no entry yet (Preview until they pick).
  defaultFileViewMode: FileViewMode;
  // `isUserChoice`: the user flipped the switch — also becomes the default.
  // Code switching it (revealing lines) doesn't.
  setFileViewMode: (
    path: string,
    mode: FileViewMode,
    isUserChoice?: boolean,
  ) => void;
  // `from` (a file or folder) was renamed or moved to `to`: open files and
  // their tabs under it follow, but for those that `stays` says so of.
  followMovedPath: (
    from: string,
    to: string,
    stays?: (path: string) => boolean,
  ) => void;
  // `path` went to the trash: tabs of files under it close, except those
  // with unsaved edits, which stay marked deleted.
  handleDeletedPath: (path: string) => void;
  setActive: (path: string) => void;
  updateContent: (path: string, content: string) => void;
  // Rejects if it can't be saved. One that's another on disk by now isn't
  // (`OpenFile.otherVersion`), unless `isOverwriting`: the user agreed to write
  // over that one.
  saveFile: (path: string, isOverwriting?: boolean) => Promise<void>;
  // Has what's on disk instead of the unsaved edits.
  discardEdits: (path: string) => Promise<void>;
  // Re-reads every open file with no unsaved edits that is stale or sits in one
  // of `folders` (by their path from the checkout on; undefined for any), so an
  // agent's edit shows up in its open tab and the review comments on it
  // re-anchor. A file with unsaved edits keeps them.
  reloadChangedFiles: (
    checkoutPath: string,
    folders: string[] | undefined,
  ) => Promise<void>;
}

export type FileViewMode = "preview" | "source";

type Lines = { startLine: number; endLine: number };

export const projectSlice: StateCreator<AppStore, [], [], ProjectSlice> = (
  set,
  get,
  store,
) => ({
  projectRoot: null,
  projectId: null,
  openFiles: [],
  activePath: null,

  addProject: async (dir) => {
    const { rootPath } = await addProject(dir);
    await get().startNewThread(rootPath);
  },

  revealLines: null,
  clearRevealLines: () => set({ revealLines: null }),

  fileViewModes: {},
  defaultFileViewMode:
    localStorageJson.read<FileViewMode>(LS_KEYS.fileViewMode, "preview") ===
    "source"
      ? "source"
      : "preview",
  setFileViewMode: (path, mode, isUserChoice) => {
    if (isUserChoice) localStorageJson.write(LS_KEYS.fileViewMode, mode);
    set((s) => ({
      fileViewModes: { ...s.fileViewModes, [path]: mode },
      ...(isUserChoice ? { defaultFileViewMode: mode } : {}),
    }));
  },

  openFile: async (path, name, lines) => {
    if (!lines && opensAsPage(path)) {
      get().openPreviewTab({ path });
      return;
    }
    await get().openInEditor(path, name, lines);
  },

  openInEditor: async (path, name, lines) => {
    const checkout = shownCheckout(get());
    if (!checkout) return;
    if (!get().openFiles.some((f) => f.path === path)) {
      const file = await readOpenFile(checkout.ref, path, name);
      set((s) => ({
        openFiles: s.openFiles.some((f) => f.path === path)
          ? s.openFiles
          : [...s.openFiles, file],
      }));
    }
    if (lines) set({ revealLines: { path, ...lines } });
    get().openPanelTab("file", { path, label: name });
  },

  followMovedPath: (from, to, stays) => {
    const before = [...get().panelTabs, ...get().threadTabs];
    set((s) => {
      const move = (p: string | undefined) =>
        p === undefined || stays?.(p) ? null : rebasePath(p, from, to);
      const tab = (t: WorkspaceTab): WorkspaceTab => {
        const isOfFile = t.kind === "file" || t.kind === "browser";
        const path = isOfFile ? move(t.path) : null;
        if (!path) return t;
        if (t.kind === "browser") return pageTabFromStart(t, path);
        return {
          ...t,
          id: panelTabIdFor("file", path),
          path,
          label: baseName(path),
        };
      };
      const panelTabs = s.panelTabs.map(tab);
      const threadTabs = s.threadTabs.map(tab);
      return {
        panelTabs,
        threadTabs,
        activePanelTabId: s.panelTabs.some((t) => t.id === s.activePanelTabId)
          ? (panelTabs[
              s.panelTabs.findIndex((t) => t.id === s.activePanelTabId)
            ]?.id ?? s.activePanelTabId)
          : s.activePanelTabId,
        activeThreadTabId:
          threadTabs[
            s.threadTabs.findIndex((t) => t.id === s.activeThreadTabId)
          ]?.id ?? s.activeThreadTabId,
        openFiles: s.openFiles.map((f) => {
          const path = move(f.path);
          if (!path) return f;
          return { ...f, path, name: baseName(path), hostPath: undefined };
        }),
        activePath: s.activePath ? (move(s.activePath) ?? s.activePath) : null,
        fileViewModes: Object.fromEntries(
          Object.entries(s.fileViewModes).map(([p, m]) => [move(p) ?? p, m]),
        ),
      };
    });
    for (const t of [...get().panelTabs, ...get().threadTabs]) {
      if (t.kind !== "browser" || !t.path) continue;
      const { path } = before.find(({ id }) => id === t.id) ?? t;
      if (path !== t.path) reopenFilePage(t.id, t.path);
    }
    get().persistActiveThreadTabState();
  },

  handleDeletedPath: (path) => {
    // A page of a file that's gone has nothing to show.
    for (const t of [...get().threadTabs, ...get().panelTabs]) {
      if (t.kind === "browser" && t.path && isSameOrUnder(t.path, path)) {
        get().closeTab(t.id);
      }
    }
    const gone = get().openFiles.filter((f) => isSameOrUnder(f.path, path));
    if (gone.length === 0) return;
    const kept = new Set(gone.filter((f) => f.dirty).map((f) => f.path));
    set((s) => ({
      openFiles: s.openFiles.map((f) =>
        kept.has(f.path) ? { ...f, deleted: true } : f,
      ),
    }));
    for (const f of gone) {
      if (!kept.has(f.path)) get().closeTab(panelTabIdFor("file", f.path));
    }
  },

  setActive: (path) => set({ activePath: path }),

  updateContent: (path, content) =>
    set((s) => ({
      openFiles: s.openFiles.map((f) =>
        f.path === path ? { ...f, content, dirty: true } : f,
      ),
    })),

  saveFile: async (path, isOverwriting = false) => {
    const before = saving.get(path)?.catch(() => {});
    const saved = Promise.resolve(before).then(() =>
      save(store, path, isOverwriting),
    );
    saving.set(path, saved);
    try {
      await saved;
    } finally {
      if (saving.get(path) === saved) saving.delete(path);
    }
  },

  discardEdits: async (path) => {
    const checkout = shownCheckout(get());
    const file = get().openFiles.find((f) => f.path === path);
    if (!checkout || !file) return;
    const fresh = await readOpenFile(checkout.ref, path, file.name);
    changeFile(store, path, (f) => ({ ...fresh, version: f.version + 1 }));
  },

  reloadChangedFiles: async (checkoutPath, folders) => {
    const hasChanged = (path: string) =>
      !folders || folders.includes(pathIn(checkoutPath, parentDir(path)));
    const stale = get().openFiles.filter(
      (f) => !f.dirty && (f.isStale || hasChanged(f.path)),
    );
    await Promise.all(stale.map((f) => reload(store, checkoutPath, f.path)));
  },
});
