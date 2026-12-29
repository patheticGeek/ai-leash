import type { PendingMessage } from "@ai-leash/core/transcript";
import type { NewWorktree, Thread, ThreadPick } from "@ai-leash/core/types";
import type { StateCreator } from "zustand";
import { checkoutOfThread, type ShownCheckout } from "../data/checkouts";
import { loadComposer } from "../data/composer";
import { drafts, giveBack, importOldNewThreadDraft } from "../data/drafts";
import { listWorktrees } from "../data/git";
import {
  getProjects,
  openProject,
  projectAt,
  projectRootOf,
} from "../data/projects";
import { threadStreams } from "../data/threadStreams";
import {
  findThread,
  getThread,
  getThreads,
  openBoardThread,
  startThread,
} from "../data/threads";
import { LS_KEYS } from "../lib/localStorageKeys";
import { giveTerminalThread } from "../lib/terminalSessions";
import type { AppStore } from "./index";
import type { WorkspaceTab } from "./panelSlice";
import {
  endTabs,
  PRIMARY_THREAD_TAB,
  withProjectThreadTab,
} from "./panelSlice";
import { readOpenFile } from "./projectSlice";
import { type PickChange, picksSaved, withChange } from "./selectionSlice";

// A "new thread" that hasn't sent its first message yet: what it will start
// with once it does. Lives only here, in memory — it has no id, no row, and
// nothing about it exists in Rust or on disk (`startDraft` is where all of
// that starts).
export interface NewThreadDraft {
  // `null`: a thread with no project (`startNewProjectlessThread`).
  projectRoot: string | null;
  // `null` means the primary checkout.
  worktreePath: string | null;
  // What the user picked for it. The rest is the host's to say.
  pick: ThreadPick;
}

// The new worktree a project's next thread is to have is kept with its draft,
// on the host. It's made when the thread starts.
function setNewWorktree(projectId: string, newWorktree?: NewWorktree) {
  drafts.change({ projectId }, (draft) =>
    draft.newWorktree === newWorktree ? draft : { ...draft, newWorktree },
  );
}

// See `ThreadSlice.rememberedDraftWorktree`.
const rememberedWorktree = ({ projectRoot, worktreePath }: NewThreadDraft) =>
  worktreePath && projectRoot !== null ? { projectRoot, worktreePath } : null;

// How many recently opened threads stay mounted (`keptThreads`),
// boards included. Each holds its transcript's on-screen rows (it's
// virtualized) and its stream's listeners; a board, its cards too.
export const KEPT_THREADS = 5;

// Guards `openThread`/`startNewThread` against racing each
// other when called in rapid succession (e.g. double-clicking two
// different nav panel rows, or a click landing while `initializeStartupThread`
// is still resolving). Each call captures its own token right before the
// only `await` that can be outraced (`openProject`) and bails
// without touching any state if a newer switch has since started — so a
// slow response to an abandoned switch can never land after, and clobber,
// whichever switch actually "won". Deliberately a plain module-level
// counter rather than store state: it's pure call-ordering bookkeeping,
// nothing ever renders from it.
let latestSwitchToken = 0;

// A thread the host didn't tell of, such as one that was done long ago.
const findListed = async (id: string) => (await findThread(id)).thread;

export interface ThreadSlice {
  // The thread currently shown in the center pane — null while a new
  // thread (`draft`) is shown instead, or before any project is known. A
  // new thread gets its id only when its first message is sent
  // (`startDraft`).
  //
  // The threads themselves are the host's (`data/threads.ts`): this slice
  // keeps only which of them this window shows, and how.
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
  // not by `startDraft` — `TabContentHost` keys the primary thread on it, so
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
  initializeStartupThread: () => Promise<void>;
  openThread: (id: string) => Promise<void>;
  // Opens `projectRoot`'s board — its board thread, created on first use.
  openProjectBoard: (projectRoot: string) => Promise<void>;
  // Opens a task on its project's board. The board takes it from `taskToOpen`
  // once it's shown (`BoardTab`).
  openTask: (projectRoot: string, taskId: string) => Promise<void>;
  taskToOpen: { projectRoot: string; taskId: string } | null;
  // `null` starts a thread with no project, in the threads folder.
  startNewThread: (projectRoot: string | null) => Promise<void>;
  // A new thread with no project (New thread with none open, or "No project" in its picker).
  startNewProjectlessThread: () => Promise<void>;
  // The shown thread's checkout is another now, by someone else's doing: an
  // agent tied it to a project (`attach_to_project`), or its worktree went with
  // its finished task.
  followCheckout: (thread: Thread, before: Thread) => Promise<void>;
  // Files open from `from` are those of `to` now, but for unsaved ones: they
  // stay what they were, and are saved where they're from.
  leaveCheckout: (from: ShownCheckout, to: ShownCheckout) => void;
  // The open project is gone, taken out here or by another client: shows none.
  leaveProject: () => void;
  // Picks something for the shown new thread.
  pickForDraft: (change: PickChange) => void;
  setDraftWorktree: (worktreePath: string | null) => void;
  // Has the shown new thread start in a worktree that's made for it then.
  setDraftNewWorktree: (newWorktree: NewWorktree) => void;
  // Turns the shown new thread into a real one, with its first message (none
  // for one that starts with a command). It's shown as that at once; if the
  // host can't start it, it's a new thread again and this rejects. Resolves to
  // its id, once the host has it.
  startDraft: (message: PendingMessage | null) => Promise<string>;
  // Drops what this window kept of a thread that's gone, here or for another
  // client, and shows a new one if it was open.
  forgetThread: (id: string) => void;
}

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
  taskToOpen: null,

  // Restores the last active thread when it still exists; otherwise
  // sets up the last-used project as a fresh "new thread".
  initializeStartupThread: async () => {
    await get().importOldPicks();
    const lastActiveId = localStorage.getItem(LS_KEYS.lastActiveThread);
    if (lastActiveId) {
      const found = getThread(lastActiveId) ?? (await findListed(lastActiveId));
      if (found) {
        await get().openThread(lastActiveId);
        return;
      }
      localStorage.removeItem(LS_KEYS.lastActiveThread);
    }
    const [lastThread] = getThreads().sort((a, b) => b.updatedAt - a.updatedAt);
    // The last thread had no project: a new thread, again with none.
    if (lastThread && lastThread.projectId === undefined) {
      await get().startNewProjectlessThread();
      return;
    }
    const lastProjectRoot = lastThread
      ? projectRootOf(lastThread)
      : getProjects().at(-1)?.rootPath;
    if (!lastProjectRoot) return;
    // Its folder may be gone: then the window opens on no project.
    await get()
      .startNewThread(lastProjectRoot)
      .catch(() => {});
  },

  // Switches to a thread of its own (not a side thread or a sub-agent), with
  // its panel and tabs.
  openThread: async (id) => {
    const token = ++latestSwitchToken;
    const known = getThread(id);
    if (known) set({ switchingTo: id });
    const thread = known ?? (await findListed(id));
    if (!thread || token !== latestSwitchToken) return;
    // The round trips run together. The thread is followed from here
    // rather than from after the switch, so its transcript and message box are
    // there the moment `ThreadView` mounts (`threadStreams.load`).
    try {
      await Promise.all([
        // A projectless thread has no project to open.
        thread.projectId === undefined ? null : openProject(thread.projectId),
        threadStreams.load(id),
        loadComposer({ threadId: id }),
      ]);
    } catch (e) {
      if (token === latestSwitchToken) set({ switchingTo: null });
      throw e;
    }
    // A newer switch (another click, or `startNewThread`) started
    // while this one was awaiting the backend round trip — let it win
    // instead of overwriting whatever it already committed.
    if (token !== latestSwitchToken) return;

    const projectRoot = projectRootOf(thread);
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
    const { panel: restored, thread: restoredThread } = thread.isBoard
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
      if (prevThreadId && getThread(prevThreadId)) {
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
        projectId: thread.projectId ?? null,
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
        // The same thread again, in another checkout: what's typed stays.
        openFiles:
          prevThreadId === id ? s.openFiles.filter((f) => f.checkout) : [],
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
    const checkout = checkoutOfThread(thread);
    if (!checkout) return;
    for (const tab of fileTabs) {
      if (get().openFiles.some((f) => f.path === tab.path)) continue;
      try {
        const file = await readOpenFile(checkout.ref, tab.path, tab.label);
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
    const project = projectAt(projectRoot);
    if (!project) throw new Error("That project is gone.");
    const { id } = await openBoardThread(project.id);
    await get().openThread(id);
  },

  openTask: async (projectRoot, taskId) => {
    await get().openProjectBoard(projectRoot);
    get().activateTab(PRIMARY_THREAD_TAB.id);
    set({ taskToOpen: { projectRoot, taskId } });
  },

  // Shows a new thread for `projectRoot` — nothing is created for it (see
  // `NewThreadDraft`). Which agent and model it starts with is the host's to
  // say (`data/composer.ts`).
  startNewThread: async (projectRoot) => {
    const project = projectRoot === null ? null : projectAt(projectRoot);
    if (project === undefined) throw new Error("That project is gone.");
    const projectId = project?.id;
    const token = ++latestSwitchToken;
    if (projectId !== undefined) await openProject(projectId);
    // The worktree the last unsent new thread in this project picked, if
    // it still exists (see `rememberedDraftWorktree`).
    const remembered = get().rememberedDraftWorktree;
    const worktreePath =
      projectId !== undefined &&
      remembered?.projectRoot === projectRoot &&
      (await listWorktrees(projectId)
        .then((ws) => ws.some((w) => w.path === remembered.worktreePath))
        .catch(() => false))
        ? remembered.worktreePath
        : null;
    const draft: NewThreadDraft = { projectRoot, worktreePath, pick: {} };
    // It can start as the thread that's left goes on.
    await picksSaved();
    await loadComposer({ projectId, pick: draft.pick });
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
      if (prevThreadId && getThread(prevThreadId)) {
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
        projectId: projectId ?? null,
        activeThreadId: null,
        switchingTo: null,
        draft,
        rememberedDraftWorktree: rememberedWorktree(draft),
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
    importOldNewThreadDraft({ projectId });
    localStorage.removeItem(LS_KEYS.lastActiveThread);
    // An unsent new thread's tabs aren't kept, so its terminals and pages end here.
    if (!prevThreadId) endTabs([...prevPanelTabs, ...prevThreadTabs]);
  },

  startNewProjectlessThread: () => get().startNewThread(null),

  followCheckout: async (thread, before) => {
    if (thread.worktreePath !== before.worktreePath) {
      const from = checkoutOfThread(before);
      const to = checkoutOfThread(thread);
      if (from && to) get().leaveCheckout(from, to);
      await get().openThread(thread.id);
      return;
    }
    if (thread.projectId === before.projectId) return;
    // The same folder tree, so its turn and its tabs are left alone.
    if (thread.projectId !== undefined) await openProject(thread.projectId);
    if (get().activeThreadId !== thread.id) return;
    set({
      projectRoot: projectRootOf(thread),
      projectId: thread.projectId ?? null,
    });
  },

  leaveCheckout: (from, to) => {
    // What's typed isn't in the other checkout, and a page may not be.
    const { openFiles, panelTabs, threadTabs } = get();
    const unsaved = openFiles.filter((f) => f.dirty);
    const pages = [...panelTabs, ...threadTabs].filter(
      (t) => t.kind === "browser",
    );
    const left = new Set([...unsaved, ...pages].map(({ path }) => path));
    set({
      openFiles: openFiles.map((f) => ({
        ...f,
        checkout: f.dirty ? (f.checkout ?? from.ref) : undefined,
      })),
    });
    get().followMovedPath(from.path, to.path, (path) => left.has(path));
  },

  leaveProject: () => {
    // Nothing that's still on its way there may land after this.
    latestSwitchToken++;
    // An unsent new thread of the project goes too, with its tabs.
    endTabs([...get().panelTabs, ...get().threadTabs]);
    set((s) => ({
      rememberedDraftWorktree: null,
      projectRoot: null,
      projectId: null,
      activeThreadId: null,
      switchingTo: null,
      draft: null,
      viewEpoch: s.viewEpoch + 1,
      openFiles: [],
      activePath: null,
      panelTabs: [],
      activePanelTabId: null,
      threadTabs: [PRIMARY_THREAD_TAB],
      activeThreadTabId: "primary",
    }));
  },

  pickForDraft: (change) =>
    set(({ draft }) => {
      if (!draft) return {};
      const pick = withChange(draft.pick, change);
      return { draft: { ...draft, pick } };
    }),

  setDraftNewWorktree: (newWorktree) => {
    // The one there is makes way.
    get().setDraftWorktree(null);
    const { projectId } = get();
    if (get().draft && projectId) setNewWorktree(projectId, newWorktree);
  },

  setDraftWorktree: (worktreePath) => {
    const { projectId, draft } = get();
    if (draft && projectId) setNewWorktree(projectId);
    set((s) => {
      if (!s.draft) return s;
      const draft = { ...s.draft, worktreePath };
      return { draft, rememberedDraftWorktree: rememberedWorktree(draft) };
    });
  },

  startDraft: async (message) => {
    const { draft } = get();
    if (!draft) throw new Error("There's no new thread here.");
    const id = crypto.randomUUID();
    const { projectRoot, worktreePath, pick } = draft;
    const projectId =
      projectRoot === null ? undefined : projectAt(projectRoot)?.id;
    const newWorktree =
      projectId === undefined
        ? undefined
        : drafts.read({ projectId }).newWorktree;
    const started = startThread({
      threadId: id,
      projectId,
      worktreePath: newWorktree ? undefined : (worktreePath ?? undefined),
      newWorktree,
      pick,
      ...(message && {
        clientId: message.clientId,
        text: message.text,
        attachments: message.attachments.map((a) => a.id),
      }),
    });
    // The thread has it now.
    if (newWorktree && projectId !== undefined) setNewWorktree(projectId);
    threadStreams.startNew(id);
    if (message) threadStreams.setPending(id, message);
    // Its shells go with the thread from here on.
    for (const tab of [...get().threadTabs, ...get().panelTabs]) {
      if (tab.kind === "terminal" && !tab.isFromElsewhere) {
        giveTerminalThread(tab.id, id);
      }
    }
    set({ activeThreadId: id, draft: null, rememberedDraftWorktree: null });
    // Something else can be opened meanwhile.
    const isShown = () => get().activeThreadId === id;
    try {
      await started;
    } catch (e) {
      if (!isShown()) {
        // Nothing on screen says why.
        console.error(e);
      } else {
        set((s) => {
          // Its tabs stay, and are the draft's.
          const { [id]: _, ...panelStateByThread } = s.panelStateByThread;
          const { [id]: __, ...threadTabsByThread } = s.threadTabsByThread;
          return {
            activeThreadId: null,
            draft,
            rememberedDraftWorktree: rememberedWorktree(draft),
            panelStateByThread,
            threadTabsByThread,
          };
        });
      }
      // What was typed in its box since goes on in the new thread's.
      giveBack({ projectId }, drafts.read({ threadId: id }));
      // Unless another was picked meanwhile.
      if (newWorktree && projectId !== undefined) {
        if (!drafts.read({ projectId }).newWorktree) {
          setNewWorktree(projectId, newWorktree);
        }
      }
      get().forgetThread(id);
      throw e;
    }
    drafts.retry({ threadId: id });
    if (isShown()) {
      // Catches any tabs opened while this was still a new thread —
      // `persistActiveThreadTabState` skipped them until now, since there
      // was no id to save them under.
      get().persistActiveThreadTabState();
      localStorage.setItem(LS_KEYS.lastActiveThread, id);
    }
    return id;
  },

  forgetThread: (id) => {
    // A side thread's tab, or a sub-agent's.
    get().closeThreadTabs(id);
    get().forgetThreadPanelState(id);
    drafts.forget({ threadId: id });
    if (localStorage.getItem(LS_KEYS.lastActiveThread) === id) {
      localStorage.removeItem(LS_KEYS.lastActiveThread);
    }
    if (get().activeThreadId !== id) return;
    // Its project may be gone with it, which the host tells next
    // (`leaveProject`).
    void get()
      .startNewThread(get().projectRoot)
      .catch(() => {});
  },
});
