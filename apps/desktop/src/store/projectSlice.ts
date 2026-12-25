import { isBinaryFileError, mediaTypeFor } from "@ai-leash/core/workspace";
import type { StateCreator } from "zustand";
import { getThreads } from "../data/threads";
import { host } from "../lib/hostApi";
import { LS_KEYS } from "../lib/localStorageKeys";
import { baseName, isSameOrUnder, rebasePath } from "../lib/rebasePath";
import { api } from "../lib/tauriApi";
import type { AppStore } from "./index";
import { localStorageJson } from "./localStorageJson";
import {
  endTabs,
  PRIMARY_THREAD_TAB,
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
  // Deleted from disk while it had unsaved edits: the tab stays, marked.
  deleted?: boolean;
}

/** Reads a file for a tab: its text, or what kind of non-text file it is.
 * Throws when it can't be read at all (gone, outside the checkout). */
export async function readOpenFile(
  threadId: string | null,
  path: string,
  name: string,
): Promise<OpenFile> {
  const file = { path, name, content: "", dirty: false, version: 0 };
  if (mediaTypeFor(path)) return { ...file, kind: "media" };
  try {
    const content = await api.readFileText(threadId, path);
    return { ...file, kind: "text", content };
  } catch (e) {
    if (isBinaryFileError(e)) return { ...file, kind: "binary" };
    throw e;
  }
}

// Just a known project folder now — per-thread concerns (title,
// activity recency) moved to `threadSlice.ts`'s `ThreadSummary`
// once a project could have more than one thread.
export interface RecentProject {
  path: string;
  name: string;
}

// Up to 0.2 each window kept the list itself: over to the database, once.
async function importOldProjects() {
  const old = localStorageJson.read<unknown>(LS_KEYS.oldRecentProjects, []);
  if (Array.isArray(old) && old.length > 0) {
    await api.addProjects(old.map((p: RecentProject) => p.path));
  }
  localStorage.removeItem(LS_KEYS.oldRecentProjects);
}

export interface ProjectSlice {
  projectRoot: string | null;
  // Stable project UUID for `projectRoot` (`db::ensure_project`'s id, from
  // `api.setProjectRoot`'s return value) — set alongside `projectRoot` by
  // `threadSlice.ts`'s `openThread`/`startNewThread`.
  // Distinct from the path itself so debug tooling (the top bar's id display)
  // can show a real identity that survives the project folder being moved
  // or renamed on disk.
  projectId: string | null;
  openFiles: OpenFile[];
  activePath: string | null;
  // The projects the user added, in that order, as the database has them.
  recentProjects: RecentProject[];
  // Loads them. Awaited before the first render (`main.tsx`).
  loadProjects: () => Promise<void>;
  // Puts a folder last among them, unless it's there.
  listProject: (dir: string) => void;
  // Onboards a brand new project folder (the "Add project" flow:
  // `pickAndAddProject`, from the nav panel, the new-thread project picker and
  // `NoProjectState`'s CTA) and starts a
  // fresh thread for it — see `threadSlice.startNewThread`.
  addProject: (dir: string) => Promise<void>;
  // Forgets a project folder for good — including deleting every
  // thread it has, not just the folder entry, so removing a project
  // doesn't leave orphaned thread rows in the nav panel with no project
  // name to show. Routes each deletion through
  // `threadSlice.deleteThread` rather than calling
  // `api.deleteThread` directly, so the same
  // localStorage/sub-agent-bookkeeping cleanup that a normal per-thread
  // delete does can't drift out of sync with this bulk path. Reachable from the
  // nav panel project group's ⋯ / right-click menu (@ai-leash/ui's
  // `ProjectRow`), behind `RemoveProjectDialog`.
  removeProject: (root: string) => Promise<void>;
  // What the window itself does once a project is gone, whoever removed it:
  // the second half of `removeProject`, and all there is to do after a phone
  // did (`project://removed`).
  forgetRemovedProject: (root: string) => void;
  // `lines`: also scroll to and select those lines (1-based, inclusive) —
  // an inline `@path:12-18` badge's click. `FileEditorTab` picks it up from
  // `revealLines` and clears it.
  openFile: (
    path: string,
    name: string,
    lines?: { startLine: number; endLine: number },
  ) => Promise<void>;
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
  // their tabs under it follow.
  followMovedPath: (from: string, to: string) => void;
  // `path` went to the trash: tabs of files under it close, except those
  // with unsaved edits, which stay marked deleted.
  handleDeletedPath: (path: string) => void;
  setActive: (path: string) => void;
  updateContent: (path: string, content: string) => void;
  saveFile: (path: string) => Promise<void>;
  // Re-reads every open file with no unsaved edits that sits in one of
  // `changedDirs` (an `fs://changed` payload — see `useFsChangeInvalidator`),
  // so an agent's edit shows up in its open tab and the review comments on
  // it re-anchor. A file with unsaved edits keeps them.
  reloadChangedFiles: (changedDirs: string[]) => Promise<void>;
}

export type FileViewMode = "preview" | "source";

export const projectSlice: StateCreator<AppStore, [], [], ProjectSlice> = (
  set,
  get,
) => ({
  projectRoot: null,
  projectId: null,
  openFiles: [],
  activePath: null,
  recentProjects: [],

  loadProjects: async () => {
    // One that can't be handed over is tried again next time.
    await importOldProjects().catch(console.error);
    const listed = (await host.threads.listProjects())
      .filter((p) => p.listPosition !== null)
      .sort((a, b) => Number(a.listPosition) - Number(b.listPosition));
    set({
      recentProjects: listed.map(({ rootPath, name }) => ({
        path: rootPath,
        name,
      })),
    });
  },

  listProject: (dir) => {
    if (get().recentProjects.some((p) => p.path === dir)) return;
    const name = dir.split(/[\\/]/).filter(Boolean).pop() ?? dir;
    set((s) => ({
      recentProjects: [...s.recentProjects, { path: dir, name }],
    }));
    void api.addProjects([dir]);
  },

  addProject: async (dir) => {
    get().listProject(dir);
    await get().startNewThread(dir);
  },

  removeProject: async (root) => {
    // Each `deleteThread` call already removes its own row from the
    // query cache (`removeThread`), so by the time this resolves the
    // list needs no further filtering here — only this slice's own state.
    const toDelete = getThreads().filter((c) => c.projectRoot === root);
    await Promise.all(toDelete.map((c) => get().deleteThread(c.id)));
    await api.removeProject(root);
    get().forgetRemovedProject(root);
  },

  forgetRemovedProject: (root) => {
    // An unsent new thread of the project goes too, with its tabs.
    if (get().projectRoot === root) {
      endTabs([...get().panelTabs, ...get().threadTabs]);
    }
    set((s) => {
      const recentProjects = s.recentProjects.filter((p) => p.path !== root);
      const rememberedDraftWorktree =
        s.rememberedDraftWorktree?.projectRoot === root
          ? null
          : s.rememberedDraftWorktree;
      if (s.projectRoot !== root)
        return { recentProjects, rememberedDraftWorktree };
      return {
        recentProjects,
        rememberedDraftWorktree,
        projectRoot: null,
        projectId: null,
        activeThreadId: null,
        draft: null,
        viewEpoch: s.viewEpoch + 1,
        openFiles: [],
        activePath: null,
        panelTabs: [],
        activePanelTabId: null,
        threadTabs: [PRIMARY_THREAD_TAB],
        activeThreadTabId: "primary",
      };
    });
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
    // A new thread has no id yet — Rust then reads from the checkout it's
    // showing (`set_view_root`).
    const { activeThreadId: threadId, draft } = get();
    if (!threadId && !draft) return;
    if (!get().openFiles.some((f) => f.path === path)) {
      const file = await readOpenFile(threadId, path, name);
      set((s) => ({
        openFiles: s.openFiles.some((f) => f.path === path)
          ? s.openFiles
          : [...s.openFiles, file],
      }));
    }
    if (lines) set({ revealLines: { path, ...lines } });
    get().openPanelTab("file", { path, label: name });
  },

  followMovedPath: (from, to) => {
    set((s) => {
      const move = (p: string | undefined) =>
        p === undefined ? null : rebasePath(p, from, to);
      const tab = (t: WorkspaceTab): WorkspaceTab => {
        const path = t.kind === "file" ? move(t.path) : null;
        if (!path) return t;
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
          return path ? { ...f, path, name: baseName(path) } : f;
        }),
        activePath: s.activePath ? (move(s.activePath) ?? s.activePath) : null,
        fileViewModes: Object.fromEntries(
          Object.entries(s.fileViewModes).map(([p, m]) => [move(p) ?? p, m]),
        ),
      };
    });
    get().persistActiveThreadTabState();
  },

  handleDeletedPath: (path) => {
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

  saveFile: async (path) => {
    const { openFiles, activeThreadId, draft } = get();
    const file = openFiles.find((f) => f.path === path);
    if (!file || (!activeThreadId && !draft)) return;
    await api.writeFileText(activeThreadId, file.path, file.content);
    set((s) => ({
      openFiles: s.openFiles.map((f) =>
        f.path === file.path ? { ...f, dirty: false, deleted: false } : f,
      ),
    }));
  },

  reloadChangedFiles: async (changedDirs) => {
    const { openFiles, activeThreadId, draft } = get();
    if (!activeThreadId && !draft) return;
    const changed = new Set(changedDirs);
    const stale = openFiles.filter(
      (f) =>
        !f.dirty &&
        changed.has(
          f.path.slice(
            0,
            Math.max(f.path.lastIndexOf("/"), f.path.lastIndexOf("\\")),
          ),
        ),
    );
    await Promise.all(
      stale.map(async (file) => {
        let fresh: OpenFile;
        try {
          fresh = await readOpenFile(activeThreadId, file.path, file.name);
        } catch {
          // Deleted or unreadable: keep what's open.
          return;
        }
        // Still the same thread, and not typed into meanwhile.
        if (get().activeThreadId !== activeThreadId) return;
        set((s) => ({
          openFiles: s.openFiles.map((f) => {
            if (f.path !== file.path || f.dirty) return f;
            // A viewer re-reads the file itself; there's no telling from
            // here whether its bytes changed.
            if (fresh.kind === "media") return { ...f, version: f.version + 1 };
            if (f.kind === fresh.kind && f.content === fresh.content) return f;
            return {
              ...f,
              kind: fresh.kind,
              content: fresh.content,
              version: f.version + 1,
            };
          }),
        }));
      }),
    );
  },
});
