import type { StateCreator } from "zustand";
import { getPreferences } from "../data/preferences";
import { invalidateProjects } from "../data/projects";
import {
  forgetPrefetchedThreadHistory,
  needsHistoryPrefetch,
  PRESS_REUSE_MS,
  prefetchThreadHistory,
} from "../data/threadHistory";
import {
  fetchThreads,
  getThreads,
  insertThread,
  patchThread,
  refreshThreads,
  removeThread,
} from "../data/threads";
import { host } from "../lib/hostApi";
import { LS_KEYS } from "../lib/localStorageKeys";
import { api } from "../lib/tauriApi";
import { threadDraftKey } from "../lib/threadDraft";
import { getThreadsRoot, loadThreadsRoot } from "../lib/threadsRoot";
import type { AppStore } from "./index";
import { localStorageJson } from "./localStorageJson";
import type { WorkspaceTab } from "./panelSlice";
import {
  endTabs,
  PRIMARY_THREAD_TAB,
  withProjectThreadTab,
} from "./panelSlice";
import type { PermissionMode } from "./permissionSlice";
import { readOpenFile } from "./projectSlice";
import type { ThreadBackendSelection } from "./selectionSlice";

// The canonical shape now lives in `lib/tauriApi.ts` (the wire type) and is
// re-exported via `data/threads.ts` — this file only owns the actions
// around it, not the type itself. Re-exported here too so existing imports
// (`store/index.ts`, `selectionSlice.ts`, `permissionSlice.ts`) don't all need a
// new import path.
export type { ThreadSummary } from "../data/threads";

import type { ThreadSummary } from "../data/threads";

// The resolved checkout a thread runs in — a worktree, or the
// project's primary checkout when there isn't one, or the threads folder
// (`getThreadsRoot`) for a thread with no project. Backend state that's
// scoped per-checkout rather than per-thread (see `actions.rs`'s
// `run_key`) should key off this, not off a thread/thread id:
// multiple threads routinely share a checkout (every brand-new
// thread defaults to the primary root), and nothing keeps that data
// in sync across sessions on its own.
export function threadCheckoutPath(
  c: Pick<ThreadSummary, "worktreePath" | "projectRoot">,
): string {
  return c.worktreePath ?? c.projectRoot ?? getThreadsRoot();
}

// A "new thread" that hasn't sent its first message yet: what it will start
// with once it does. Lives only here, in memory — it has no id, no row, and
// nothing about it exists in Rust or on disk (`promoteDraft` is where all of
// that starts). `selection`/`permissionMode` are null until something picks
// them, falling back to the app's defaults.
export interface NewThreadDraft {
  // `null`: a thread with no project (`startNewProjectlessThread`).
  projectRoot: string | null;
  // `null` means the primary checkout.
  worktreePath: string | null;
  selection: ThreadBackendSelection | null;
  permissionMode: PermissionMode | null;
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

// How many recently opened threads stay mounted (`keptThreads`),
// boards included. Each holds its transcript's on-screen rows (it's
// virtualized) and its stream's listeners; a board, its cards too.
export const KEPT_THREADS = 5;

// Guards `openThread`/`startNewThread` against racing each
// other when called in rapid succession (e.g. double-clicking two
// different nav panel rows, or a click landing while `initializeStartupThread`
// is still resolving). Each call captures its own token right before the
// only `await` that can be outraced (`api.setProjectRoot`) and bails
// without touching any state if a newer switch has since started — so a
// slow response to an abandoned switch can never land after, and clobber,
// whichever switch actually "won". Deliberately a plain module-level
// counter rather than store state: it's pure call-ordering bookkeeping,
// nothing ever renders from it.
let latestSwitchToken = 0;

export interface ThreadSlice {
  // The thread currently shown in the center pane — null while a new
  // thread (`draft`) is shown instead, or before any project is known. A
  // new thread gets its id only when its first message is sent
  // (`promoteDraft`).
  //
  // The list itself (`threads`) is no longer Zustand state — see
  // `data/threads.ts`'s `useThreads()`/`getThreads()` —
  // this slice keeps only what's genuinely per-thread UI state, plus the
  // actions that drive both.
  activeThreadId: string | null;
  // The new thread being shown, if that's what's shown — see
  // `NewThreadDraft`.
  draft: NewThreadDraft | null;
  // The worktree an unsent new thread picked (`setDraftWorktree`), so
  // leaving it (to copy something from another thread, say) and pressing New
  // thread again in the same project starts in that worktree, not the
  // primary checkout. Dropped when a thread in another project (or no
  // project) is opened, when the thread is sent, or if the worktree is gone
  // by the next new thread.
  rememberedDraftWorktree: {
    projectRoot: string;
    worktreePath: string;
  } | null;
  // Bumped by every switch (`openThread`/`startNewThread`) but
  // not by `promoteDraft` — `TabContentHost` keys the primary thread on it, so
  // a new thread turning into a real thread keeps the same mounted
  // panel (and the composer's state) while a real switch still remounts.
  viewEpoch: number;
  // The thread an `openThread` is switching to, from the click
  // until it's shown: the nav panel highlights it at once (`NavPanel`), rather
  // than after the backend round trips and the new thread's render.
  switchingTo: string | null;
  // The threads opened most recently, boards included, newest first,
  // at most `KEPT_THREADS`: each stays mounted (hidden) after you switch away,
  // so switching back only shows it again — see `TabContentHost`. Not a new
  // thread that just got its id (it stays on the per-switch primary thread
  // until it's opened again).
  keptThreads: string[];
  // The checkout each known thread is currently pinned to — mirrors
  // `threads[*].worktreePath`, set ahead of the row itself landing.
  checkoutPathByThread: Record<string, string>;
  loadAllThreads: () => Promise<void>;
  initializeStartupThread: () => Promise<void>;
  openThread: (id: string) => Promise<void>;
  // Opens `projectRoot`'s board — its board thread, created on first use.
  openProjectBoard: (projectRoot: string) => Promise<void>;
  // `null` starts a thread with no project, in the threads folder.
  startNewThread: (projectRoot: string | null) => Promise<void>;
  // A new thread with no project (New thread with none open, or "No project" in its picker).
  startNewProjectlessThread: () => Promise<void>;
  // An agent tied projectless thread `threadId` to `projectRoot`
  // (`attach_to_project`, the `thread://attached` event): lists the
  // project if it's new to the nav panel, and if the thread is the one shown,
  // makes its project the open one.
  handleThreadAttached: (attached: {
    threadId: string;
    projectRoot: string;
    projectId: string;
  }) => Promise<void>;
  setDraftSelection: (selection: ThreadBackendSelection) => void;
  setDraftPermissionMode: (mode: PermissionMode) => void;
  setDraftWorktree: (worktreePath: string | null) => void;
  // Turns the shown new thread into a real thread as its first
  // message is sent: mints its id, carries the draft's picks over to it and
  // lists it. Returns the id, or null if no new thread is shown.
  promoteDraft: () => string | null;
  markThreadStarted: (
    id: string,
    projectRoot: string | null,
    worktreePath?: string | null,
  ) => void;
  touchThreadActivity: (id: string) => void;
  setThreadTitle: (id: string, title: string | null) => void;
  setThreadDone: (id: string, done: boolean) => Promise<void>;
  deleteThread: (id: string) => Promise<void>;
  // The same for one that was deleted somewhere else, such as on a phone: a
  // listed thread, or a side thread with a tab here.
  forgetDeletedThread: (id: string) => Promise<void>;
}

// The backend tells of a deletion before the call for it returns.
const deletingHere = new Set<string>();

export const threadSlice: StateCreator<AppStore, [], [], ThreadSlice> = (
  set,
  get,
) => ({
  activeThreadId: null,
  draft: null,
  rememberedDraftWorktree: null,
  viewEpoch: 0,
  switchingTo: null,
  keptThreads: [],
  checkoutPathByThread: {},

  // Backend is the source of truth (SQLite, kept indefinitely) — a plain
  // fetch is safe here (no merge-with-optimistic-rows dance needed): this
  // only ever runs once, from `initializeStartupThread` at boot, before
  // anything could have optimistically inserted a still-unsent thread
  // (`markThreadStarted`).
  loadAllThreads: async () => {
    const rows = await fetchThreads();
    get().hydrateThreadBackendFromRows(rows);
    get().hydratePermissionModeFromRows(rows);
  },

  // Restores the last active thread when it still exists; otherwise
  // sets up the last-used project as a fresh "new thread".
  initializeStartupThread: async () => {
    await Promise.all([get().loadAllThreads(), loadThreadsRoot()]);
    const threads = getThreads();
    const lastActiveId = localStorage.getItem(LS_KEYS.lastActiveThread);
    if (lastActiveId && threads.some((c) => c.id === lastActiveId)) {
      await get().openThread(lastActiveId);
      return;
    }
    if (lastActiveId) {
      localStorage.removeItem(LS_KEYS.lastActiveThread);
    }
    const { recentProjects } = get();
    const lastThread = [...threads].sort(
      (a, b) => b.updatedAt - a.updatedAt,
    )[0];
    // The last thread had no project: a new thread, again with none.
    if (lastThread && lastThread.projectRoot === null) {
      await get().startNewProjectlessThread();
      return;
    }
    if (recentProjects.length === 0) return;
    const lastProjectRoot =
      lastThread?.projectRoot ?? recentProjects[recentProjects.length - 1].path;
    if (!recentProjects.some((p) => p.path === lastProjectRoot)) return;
    try {
      await get().startNewThread(lastProjectRoot);
    } catch {
      set((s) => ({
        recentProjects: s.recentProjects.filter(
          (p) => p.path !== lastProjectRoot,
        ),
      }));
    }
  },

  // Switches to an already-listed thread — sets the backend's global
  // project root (see the module doc on why this must happen: messages are
  // stamped with whichever project root is currently open, not one stored
  // per-thread), then swaps panel/thread-tab state exactly like the old
  // `openProject` did, just keyed by thread id instead of project path.
  openThread: async (id) => {
    const thread = getThreads().find((c) => c.id === id);
    if (!thread) return;
    // A thread created in Rust after startup (a started board task)
    // hasn't had its backend/permission picks loaded yet. A no-op for any
    // already known.
    get().hydrateThreadBackendFromRows([thread]);
    get().hydratePermissionModeFromRows([thread]);
    const { projectRoot } = thread;
    const checkoutPath = threadCheckoutPath(thread);
    const token = ++latestSwitchToken;
    set({ switchingTo: id });
    // The three round trips run together. The transcript is loaded
    // alongside the others rather than after the switch, so it's ready the
    // moment `ThreadView` mounts — see `data/threadHistory.ts`. A
    // failure just leaves its thread stream (`threadStreams.ts`) to load it
    // itself, as it does for any other open.
    let projectId: string | null;
    try {
      [projectId] = await Promise.all([
        // A projectless thread has no project to open; the last one opened
        // stays the global root in Rust, which nothing of this thread reads.
        projectRoot === null ? null : api.setProjectRoot(projectRoot),
        // Restores this thread's own checkout (primary or worktree) —
        // separate from the global `project_root` above, which only drives
        // the file tree / terminal's "focused" project. See `BranchBar`.
        api.setThreadRoot(id, projectRoot, checkoutPath),
        needsHistoryPrefetch(id)
          ? prefetchThreadHistory(id, PRESS_REUSE_MS).catch(() => {})
          : null,
      ]);
    } catch (e) {
      if (token === latestSwitchToken) set({ switchingTo: null });
      throw e;
    }
    // Opening stamps the project's `last_opened_at` — the nav panel's recency.
    if (projectRoot !== null) invalidateProjects();
    // A newer switch (another click, or `startNewThread`) started
    // while this one was awaiting the backend round trip — let it win
    // instead of overwriting whatever it already committed.
    if (token !== latestSwitchToken) {
      forgetPrefetchedThreadHistory(id);
      return;
    }

    // Read fresh, not before the `await` above — otherwise this could be
    // stamping a panel-state snapshot for a `prevThreadId` that's already
    // stale by the time it's actually written.
    const prevThreadId = get().activeThreadId;
    const prevPanelTabs = get().panelTabs;
    const prevActivePanelTabId = get().activePanelTabId;
    const prevThreadTabs = get().threadTabs;
    const prevActiveThreadTabId = get().activeThreadTabId;

    // A project's board thread always has its thread tab (`withProjectThreadTab`).
    const saved = {
      panel: get().panelStateByThread[id],
      thread: get().threadTabsByThread[id],
    };
    const { panel: restored, thread: restoredThread } =
      thread.role === "project"
        ? withProjectThreadTab(saved.panel, saved.thread)
        : saved;
    const restoredActiveFile = [
      restored?.panelTabs.find((t) => t.id === restored.activePanelTabId),
      restoredThread?.threadTabs.find(
        (t) => t.id === restoredThread.activeThreadTabId,
      ),
    ].find((t) => t?.kind === "file");

    set((s) => {
      const panelStateByThread = { ...s.panelStateByThread };
      const threadTabsByThread = { ...s.threadTabsByThread };
      const checkoutPathByThread = {
        ...s.checkoutPathByThread,
        [id]: checkoutPath,
      };
      if (prevThreadId && getThreads().some((c) => c.id === prevThreadId)) {
        panelStateByThread[prevThreadId] = {
          panelTabs: prevPanelTabs,
          activePanelTabId: prevActivePanelTabId,
          sidePanelOpen: get().sidePanelOpen,
          rightPanelWidth: get().rightPanelWidth,
        };
        threadTabsByThread[prevThreadId] = {
          threadTabs: prevThreadTabs,
          activeThreadTabId: prevActiveThreadTabId,
        };
      }
      return {
        projectRoot,
        projectId,
        activeThreadId: id,
        rememberedDraftWorktree:
          s.rememberedDraftWorktree?.projectRoot === projectRoot
            ? s.rememberedDraftWorktree
            : null,
        switchingTo: null,
        keptThreads: [id, ...s.keptThreads.filter((k) => k !== id)].slice(
          0,
          KEPT_THREADS,
        ),
        draft: null,
        viewEpoch: s.viewEpoch + 1,
        checkoutPathByThread,
        openFiles: [],
        activePath: restoredActiveFile?.path ?? null,
        panelTabs: restored?.panelTabs ?? [],
        activePanelTabId: restored?.activePanelTabId ?? null,
        sidePanelOpen: restored?.sidePanelOpen ?? s.defaultSidePanelOpen,
        rightPanelWidth: restored?.rightPanelWidth ?? s.defaultRightPanelWidth,
        panelStateByThread,
        threadTabs: restoredThread?.threadTabs ?? [PRIMARY_THREAD_TAB],
        activeThreadTabId: restoredThread?.activeThreadTabId ?? "primary",
        threadTabsByThread,
      };
    });
    localStorage.setItem(LS_KEYS.lastActiveThread, id);
    // An unsent new thread's tabs aren't kept, so its terminals and pages end here.
    if (!prevThreadId) endTabs([...prevPanelTabs, ...prevThreadTabs]);

    const fileTabs = [
      ...(restored?.panelTabs ?? []),
      ...(restoredThread?.threadTabs ?? []),
    ].filter(
      (t): t is WorkspaceTab & { path: string } =>
        t.kind === "file" && !!t.path,
    );
    for (const tab of fileTabs) {
      try {
        const file = await readOpenFile(id, tab.path, tab.label);
        set((s) => ({
          openFiles: s.openFiles.some((f) => f.path === tab.path)
            ? s.openFiles
            : [...s.openFiles, file],
        }));
      } catch {
        get().closeTab(tab.id);
      }
    }
  },

  openProjectBoard: async (projectRoot) => {
    const id = await host.board.openProjectThread(projectRoot);
    if (!getThreads().some((c) => c.id === id)) {
      await refreshThreads();
    }
    await get().openThread(id);
  },

  // Shows a new thread for `projectRoot` — nothing is created for it (see
  // `NewThreadDraft`). Its backend/model choice and permission level start
  // from that project's most-recently-used thread (if any), so a new
  // thread in a project you've already talked to starts from the same
  // settings instead of the app's global default, unless Settings > Threads sets a
  // task/normal thread default, which then wins. Set before
  // `ThreadView`/`useThread` mount and read it via their lazy
  // `useState` initializers.
  startNewThread: async (projectRoot) => {
    const prior = [...getThreads()]
      .filter((c) => c.projectRoot === projectRoot)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    // Settings > Threads's task and other-thread defaults come first; the last thread's
    // picks only fill what they leave unset. Permission is always theirs.
    const p = getPreferences();
    const carried = prior ? get().backendByThread[prior.id] : undefined;
    let selection: ThreadBackendSelection | null = null;
    if (!p.taskThreadDefaultBackend && carried) {
      selection = {
        ...carried,
        model: p.taskThreadDefaultModel || carried.model,
        effort: p.taskThreadDefaultEffort || carried.effort,
        agentMode: p.taskThreadDefaultAgentMode || carried.agentMode,
      };
    }
    const token = ++latestSwitchToken;
    const projectId =
      projectRoot === null ? null : await api.setProjectRoot(projectRoot);
    // Opening stamps the project's `last_opened_at` — the nav panel's recency.
    if (projectRoot !== null) invalidateProjects();
    // The worktree the last unsent new thread in this project picked, if
    // it still exists (see `rememberedDraftWorktree`).
    const remembered = get().rememberedDraftWorktree;
    const worktreePath =
      projectRoot !== null &&
      remembered?.projectRoot === projectRoot &&
      (await api
        .listGitWorktrees(projectRoot)
        .then((ws) => ws.some((w) => w.path === remembered.worktreePath))
        .catch(() => false))
        ? remembered.worktreePath
        : null;
    const draft: NewThreadDraft = {
      projectRoot,
      worktreePath,
      selection,
      permissionMode: null,
    };
    await api.setViewRoot(
      worktreePath ?? projectRoot ?? (await loadThreadsRoot()),
    );
    // See `openThread`'s identical guard — a newer switch already won.
    if (token !== latestSwitchToken) return;

    const prevThreadId = get().activeThreadId;
    const prevPanelTabs = get().panelTabs;
    const prevActivePanelTabId = get().activePanelTabId;
    const prevThreadTabs = get().threadTabs;
    const prevActiveThreadTabId = get().activeThreadTabId;

    set((s) => {
      const panelStateByThread = { ...s.panelStateByThread };
      const threadTabsByThread = { ...s.threadTabsByThread };
      if (prevThreadId && getThreads().some((c) => c.id === prevThreadId)) {
        panelStateByThread[prevThreadId] = {
          panelTabs: prevPanelTabs,
          activePanelTabId: prevActivePanelTabId,
          sidePanelOpen: get().sidePanelOpen,
          rightPanelWidth: get().rightPanelWidth,
        };
        threadTabsByThread[prevThreadId] = {
          threadTabs: prevThreadTabs,
          activeThreadTabId: prevActiveThreadTabId,
        };
      }
      return {
        projectRoot,
        projectId,
        activeThreadId: null,
        switchingTo: null,
        draft,
        rememberedDraftWorktree:
          worktreePath && projectRoot !== null
            ? { projectRoot, worktreePath }
            : null,
        viewEpoch: s.viewEpoch + 1,
        openFiles: [],
        activePath: null,
        panelTabs: [],
        activePanelTabId: null,
        sidePanelOpen: s.defaultSidePanelOpen,
        rightPanelWidth: s.defaultRightPanelWidth,
        panelStateByThread,
        threadTabs: [PRIMARY_THREAD_TAB],
        activeThreadTabId: "primary",
        threadTabsByThread,
      };
    });
    localStorage.removeItem(LS_KEYS.lastActiveThread);
    // An unsent new thread's tabs aren't kept, so its terminals and pages end here.
    if (!prevThreadId) endTabs([...prevPanelTabs, ...prevThreadTabs]);
  },

  startNewProjectlessThread: () => get().startNewThread(null),

  handleThreadAttached: async ({ threadId, projectRoot }) => {
    set((s) => {
      if (s.recentProjects.some((p) => p.path === projectRoot)) return s;
      const name =
        projectRoot.split(/[\\/]/).filter(Boolean).pop() ?? projectRoot;
      const recentProjects = [...s.recentProjects, { path: projectRoot, name }];
      localStorageJson.write(LS_KEYS.recentProjects, recentProjects);
      return { recentProjects };
    });
    // Moves the row in the nav panel now rather than on the refetch.
    patchThread(threadId, (c) => ({
      ...c,
      projectRoot,
      worktreePath: null,
    }));
    set((s) => ({
      checkoutPathByThread: {
        ...s.checkoutPathByThread,
        [threadId]: projectRoot,
      },
    }));
    // Attaching stamped the project's `last_opened_at`, like opening it.
    invalidateProjects();
    await refreshThreads();
    if (get().activeThreadId !== threadId) return;
    const projectId = await api.setProjectRoot(projectRoot);
    // Rust already moved the thread's checkout; this points the file tree
    // and terminal at it too. Same cwd, so its connection is left alone.
    await api.setThreadRoot(threadId, projectRoot, projectRoot);
    if (get().activeThreadId !== threadId) return;
    set({ projectRoot, projectId });
  },

  setDraftSelection: (selection) =>
    set((s) => (s.draft ? { draft: { ...s.draft, selection } } : s)),

  setDraftPermissionMode: (permissionMode) =>
    set((s) => (s.draft ? { draft: { ...s.draft, permissionMode } } : s)),

  setDraftWorktree: (worktreePath) =>
    set((s) => {
      if (!s.draft) return s;
      const { projectRoot } = s.draft;
      return {
        draft: { ...s.draft, worktreePath },
        rememberedDraftWorktree:
          worktreePath && projectRoot !== null
            ? { projectRoot, worktreePath }
            : null,
      };
    }),

  promoteDraft: () => {
    const { draft } = get();
    if (!draft) return null;
    const id = crypto.randomUUID();
    set((s) => ({
      activeThreadId: id,
      draft: null,
      rememberedDraftWorktree: null,
      backendByThread: draft.selection
        ? { ...s.backendByThread, [id]: draft.selection }
        : s.backendByThread,
      permissionMode: draft.permissionMode
        ? { ...s.permissionMode, [id]: draft.permissionMode }
        : s.permissionMode,
    }));
    get().markThreadStarted(id, draft.projectRoot, draft.worktreePath);
    return id;
  },

  // Optimistic insert the moment a new thread's first message is actually
  // sent (via `promoteDraft`, before the backend round trip) — this is what
  // lists it in the nav panel without waiting on anything async. No-op if
  // already present.
  markThreadStarted: (id, projectRoot, worktreePath = null) => {
    const alreadyListed = getThreads().some((c) => c.id === id);
    if (!alreadyListed) {
      const { projectRoot: currentRoot, projectId: currentProjectId } = get();
      insertThread({
        id,
        projectRoot,
        // Mirrors what the backend stamps this row with (see
        // `db::upsert_thread`'s `ensure_project_connection`) —
        // the id of the project this thread was started in, which is
        // the open one. Left null (until the next
        // `loadAllThreads` reconciles it) in the unexpected case
        // where it isn't, rather than guessing a wrong id.
        projectId: currentRoot === projectRoot ? currentProjectId : null,
        title: null,
        updatedAt: nowSeconds(),
        lastReplyAt: null,
        done: false,
        // Not yet known — this placeholder row is only for the nav panel
        // list; `backendByThread`/`permissionMode` (seeded from the
        // draft by `promoteDraft`) are what everything else actually reads.
        backend: null,
        model: null,
        effort: null,
        agentMode: null,
        permissionMode: null,
        role: null,
        taskId: null,
        taskNumber: null,
        worktreePath,
      });
      set((s) => ({
        checkoutPathByThread: {
          ...s.checkoutPathByThread,
          [id]: worktreePath ?? projectRoot ?? getThreadsRoot(),
        },
      }));
    }
    // Catches any tabs opened while this was still a new thread —
    // `persistActiveThreadTabState` skipped them until now, since there
    // was no id to save them under.
    get().persistActiveThreadTabState();
    if (get().activeThreadId === id) {
      localStorage.setItem(LS_KEYS.lastActiveThread, id);
    }
    // This thread just became real — persist the picks it carried
    // over from its draft. Only on the transition itself: an
    // already-listed thread is a no-op above.
    if (!alreadyListed) {
      const backend = get().backendByThread[id];
      if (backend) get().setThreadBackend(id, backend);
      const mode = get().permissionMode[id];
      if (mode) get().setPermissionMode(id, mode);
    }
  },

  touchThreadActivity: (id) =>
    patchThread(id, (c) => ({ ...c, updatedAt: nowSeconds() })),

  setThreadTitle: (id, title) => patchThread(id, (c) => ({ ...c, title })),

  // Reopening is optimistic. Completion waits for the backend so a task
  // thread cannot appear done before its task is finished.
  setThreadDone: async (id, done) => {
    const before = getThreads().find((c) => c.id === id)?.done;
    if (!done) patchThread(id, (c) => ({ ...c, done }));
    try {
      if (await host.threadActions.setDone(id, done)) {
        throw new Error("Finishing this task requires worktree confirmation");
      }
      if (done) patchThread(id, (c) => ({ ...c, done }));
    } catch (e) {
      if (before !== undefined) {
        patchThread(id, (c) => ({ ...c, done: before }));
      }
      throw e;
    }
  },

  // Removes a thread for good — the backend cascades its own
  // messages/title/backend/permission-mode/ACP-session rows *and* every
  // sub-agent it spawned (sub-agents are scoped to whichever thread
  // spawned them — see `db::delete_thread`'s doc comment). This
  // mirrors that on the frontend: drops the now-stale in-memory entries in
  // `backendByThread`/`permissionMode` and panel-/thread-tab state (both
  // in-memory and its disk-persisted entry) this id will never use again,
  // its thread draft and draft review comments, and any sub-agent bookkeeping (cached list/
  // `subAgentThreads`/their
  // `threadTabs`) via the same `clearSubAgentJobsForOwner` action `/clear`
  // already uses.
  deleteThread: async (id) => {
    deletingHere.add(id);
    try {
      await host.threadActions.delete(id);
    } finally {
      deletingHere.delete(id);
    }
    await get().forgetDeletedThread(id);
  },

  forgetDeletedThread: async (id) => {
    if (deletingHere.has(id)) return;
    const thread = getThreads().find((c) => c.id === id);
    get().clearSubAgentJobsForOwner(id);
    get().forgetThreadBackend(id);
    get().forgetPermissionMode(id);
    get().forgetThreadPanelState(id);
    get().closeSideThreadTab(id);
    get().clearReviewComments(id);
    try {
      localStorage.removeItem(threadDraftKey(id));
    } catch {
      // Best-effort, same as the draft read/write sites in ThreadView.tsx.
    }
    removeThread(id);
    if (localStorage.getItem(LS_KEYS.lastActiveThread) === id) {
      localStorage.removeItem(LS_KEYS.lastActiveThread);
    }
    set((s) => {
      const checkoutPathByThread = { ...s.checkoutPathByThread };
      delete checkoutPathByThread[id];
      return { checkoutPathByThread };
    });
    if (get().activeThreadId === id && thread) {
      await get().startNewThread(thread.projectRoot);
    }
  },
});
