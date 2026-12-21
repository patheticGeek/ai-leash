import type { StateCreator } from "zustand";
import {
  forgetPrefetchedConversationHistory,
  needsHistoryPrefetch,
  PRESS_REUSE_MS,
  prefetchConversationHistory,
} from "../data/conversationHistory";
import {
  fetchConversations,
  getConversations,
  insertConversation,
  patchConversation,
  refreshConversations,
  removeConversation,
} from "../data/conversations";
import { getPreferences } from "../data/preferences";
import { invalidateProjects } from "../data/projects";
import { chatDraftKey } from "../lib/chatDraft";
import { getChatsRoot, loadChatsRoot } from "../lib/chatsRoot";
import { LS_KEYS } from "../lib/localStorageKeys";
import { api } from "../lib/tauriApi";
import type { AppStore } from "./index";
import { localStorageJson } from "./localStorageJson";
import type { WorkspaceTab } from "./panelSlice";
import {
  endTerminalTabs,
  PRIMARY_CHAT_TAB,
  withProjectChatTab,
} from "./panelSlice";
import type { PermissionMode } from "./permissionSlice";
import { readOpenFile } from "./projectSlice";
import type { ConversationBackendSelection } from "./selectionSlice";

// The canonical shape now lives in `lib/tauriApi.ts` (the wire type) and is
// re-exported via `data/conversations.ts` — this file only owns the actions
// around it, not the type itself. Re-exported here too so existing imports
// (`store/index.ts`, `selectionSlice.ts`, `permissionSlice.ts`) don't all need a
// new import path.
export type { ConversationSummary } from "../data/conversations";

import type { ConversationSummary } from "../data/conversations";

// The resolved checkout a conversation runs in — a worktree, or the
// project's primary checkout when there isn't one, or the chats folder
// (`getChatsRoot`) for a chat with no project. Backend state that's
// scoped per-checkout rather than per-conversation (see `actions.rs`'s
// `run_key`) should key off this, not off a conversation/session id:
// multiple conversations routinely share a checkout (every brand-new
// conversation defaults to the primary root), and nothing keeps that data
// in sync across sessions on its own.
export function conversationCheckoutPath(
  c: Pick<ConversationSummary, "worktreePath" | "projectRoot">,
): string {
  return c.worktreePath ?? c.projectRoot ?? getChatsRoot();
}

// A "new thread" that hasn't sent its first message yet: what it will start
// with once it does. Lives only here, in memory — it has no id, no row, and
// nothing about it exists in Rust or on disk (`promoteDraft` is where all of
// that starts). `selection`/`permissionMode` are null until something picks
// them, falling back to the app's defaults.
export interface NewThreadDraft {
  // `null`: a chat with no project (`startNewChat`).
  projectRoot: string | null;
  // `null` means the primary checkout.
  worktreePath: string | null;
  selection: ConversationBackendSelection | null;
  permissionMode: PermissionMode | null;
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

// How many recently opened conversations stay mounted (`keptChats`),
// boards included. Each holds its transcript's on-screen rows (it's
// virtualized) and its stream's listeners; a board, its cards too.
export const KEPT_CHATS = 5;

// Guards `openConversation`/`startNewConversation` against racing each
// other when called in rapid succession (e.g. double-clicking two
// different sidebar rows, or a click landing while `initializeStartupSession`
// is still resolving). Each call captures its own token right before the
// only `await` that can be outraced (`api.setProjectRoot`) and bails
// without touching any state if a newer switch has since started — so a
// slow response to an abandoned switch can never land after, and clobber,
// whichever switch actually "won". Deliberately a plain module-level
// counter rather than store state: it's pure call-ordering bookkeeping,
// nothing ever renders from it.
let latestSwitchToken = 0;

export interface ConversationSlice {
  // The conversation currently shown in the center pane — null while a new
  // thread (`draft`) is shown instead, or before any project is known. A
  // new thread gets its id only when its first message is sent
  // (`promoteDraft`).
  //
  // The list itself (`conversations`) is no longer Zustand state — see
  // `data/conversations.ts`'s `useConversations()`/`getConversations()` —
  // this slice keeps only what's genuinely per-session UI state, plus the
  // actions that drive both.
  activeSessionId: string | null;
  // The new thread being shown, if that's what's shown — see
  // `NewThreadDraft`.
  draft: NewThreadDraft | null;
  // The worktree an unsent new thread picked (`setDraftWorktree`), so
  // leaving it (to copy something from another chat, say) and pressing New
  // thread again in the same project starts in that worktree, not the
  // primary checkout. Dropped when a chat in another project (or no
  // project) is opened, when the thread is sent, or if the worktree is gone
  // by the next new thread.
  rememberedDraftWorktree: {
    projectRoot: string;
    worktreePath: string;
  } | null;
  // Bumped by every switch (`openConversation`/`startNewConversation`) but
  // not by `promoteDraft` — `TabContentHost` keys the primary chat on it, so
  // a new thread turning into a real conversation keeps the same mounted
  // panel (and the composer's state) while a real switch still remounts.
  viewEpoch: number;
  // The conversation an `openConversation` is switching to, from the click
  // until it's shown: the sidebar highlights it at once (`LeftBar`), rather
  // than after the backend round trips and the new chat's render.
  switchingTo: string | null;
  // The conversations opened most recently, boards included, newest first,
  // at most `KEPT_CHATS`: each stays mounted (hidden) after you switch away,
  // so switching back only shows it again — see `TabContentHost`. Not a new
  // thread that just got its id (it stays on the per-switch primary chat
  // until it's opened again).
  keptChats: string[];
  // The checkout each known session is currently pinned to — mirrors
  // `conversations[*].worktreePath`, set ahead of the row itself landing.
  checkoutPathBySession: Record<string, string>;
  loadAllConversations: () => Promise<void>;
  initializeStartupSession: () => Promise<void>;
  openConversation: (id: string) => Promise<void>;
  // Opens `projectRoot`'s board — its board chat, created on first use.
  openProjectBoard: (projectRoot: string) => Promise<void>;
  // `null` starts a chat with no project, in the chats folder.
  startNewConversation: (projectRoot: string | null) => Promise<void>;
  // A new thread with no project (New thread with none open, or "No project" in its picker).
  startNewChat: () => Promise<void>;
  // An agent tied projectless chat `conversationId` to `projectRoot`
  // (`attach_to_project`, the `conversation://attached` event): lists the
  // project if it's new to the sidebar, and if the chat is the one shown,
  // makes its project the open one.
  handleConversationAttached: (attached: {
    conversationId: string;
    projectRoot: string;
    projectId: string;
  }) => Promise<void>;
  setDraftSelection: (selection: ConversationBackendSelection) => void;
  setDraftPermissionMode: (mode: PermissionMode) => void;
  setDraftWorktree: (worktreePath: string | null) => void;
  // Turns the shown new thread into a real conversation as its first
  // message is sent: mints its id, carries the draft's picks over to it and
  // lists it. Returns the id, or null if no new thread is shown.
  promoteDraft: () => string | null;
  markConversationStarted: (
    id: string,
    projectRoot: string | null,
    worktreePath?: string | null,
  ) => void;
  touchConversationActivity: (id: string) => void;
  setConversationTitle: (id: string, title: string | null) => void;
  setConversationDone: (id: string, done: boolean) => Promise<void>;
  deleteConversation: (id: string) => Promise<void>;
}

export const conversationSlice: StateCreator<
  AppStore,
  [],
  [],
  ConversationSlice
> = (set, get) => ({
  activeSessionId: null,
  draft: null,
  rememberedDraftWorktree: null,
  viewEpoch: 0,
  switchingTo: null,
  keptChats: [],
  checkoutPathBySession: {},

  // Backend is the source of truth (SQLite, kept indefinitely) — a plain
  // fetch is safe here (no merge-with-optimistic-rows dance needed): this
  // only ever runs once, from `initializeStartupSession` at boot, before
  // anything could have optimistically inserted a still-unsent conversation
  // (`markConversationStarted`).
  loadAllConversations: async () => {
    const rows = await fetchConversations();
    get().hydrateConversationBackendFromRows(rows);
    get().hydratePermissionModeFromRows(rows);
  },

  // Restores the last active conversation when it still exists; otherwise
  // sets up the last-used project as a fresh "new thread".
  initializeStartupSession: async () => {
    await Promise.all([get().loadAllConversations(), loadChatsRoot()]);
    const conversations = getConversations();
    const lastActiveId = localStorage.getItem(LS_KEYS.lastActiveConversation);
    if (lastActiveId && conversations.some((c) => c.id === lastActiveId)) {
      await get().openConversation(lastActiveId);
      return;
    }
    if (lastActiveId) {
      localStorage.removeItem(LS_KEYS.lastActiveConversation);
    }
    const { recentProjects } = get();
    const lastConversation = [...conversations].sort(
      (a, b) => b.updatedAt - a.updatedAt,
    )[0];
    // The last chat had no project: a new chat, again with none.
    if (lastConversation && lastConversation.projectRoot === null) {
      await get().startNewChat();
      return;
    }
    if (recentProjects.length === 0) return;
    const lastProjectRoot =
      lastConversation?.projectRoot ??
      recentProjects[recentProjects.length - 1].path;
    if (!recentProjects.some((p) => p.path === lastProjectRoot)) return;
    try {
      await get().startNewConversation(lastProjectRoot);
    } catch {
      set((s) => ({
        recentProjects: s.recentProjects.filter(
          (p) => p.path !== lastProjectRoot,
        ),
      }));
    }
  },

  // Switches to an already-listed conversation — sets the backend's global
  // project root (see the module doc on why this must happen: messages are
  // stamped with whichever project root is currently open, not one stored
  // per-conversation), then swaps panel/chat-tab state exactly like the old
  // `openProject` did, just keyed by conversation id instead of project path.
  openConversation: async (id) => {
    const conversation = getConversations().find((c) => c.id === id);
    if (!conversation) return;
    // A conversation created in Rust after startup (a started board task)
    // hasn't had its backend/permission picks loaded yet. A no-op for any
    // already known.
    get().hydrateConversationBackendFromRows([conversation]);
    get().hydratePermissionModeFromRows([conversation]);
    const { projectRoot } = conversation;
    const checkoutPath = conversationCheckoutPath(conversation);
    const token = ++latestSwitchToken;
    set({ switchingTo: id });
    // The three round trips run together. The transcript is loaded
    // alongside the others rather than after the switch, so it's ready the
    // moment `ChatPanel` mounts — see `data/conversationHistory.ts`. A
    // failure just leaves its chat stream (`chatStreams.ts`) to load it
    // itself, as it does for any other open.
    let projectId: string | null;
    try {
      [projectId] = await Promise.all([
        // A projectless chat has no project to open; the last one opened
        // stays the global root in Rust, which nothing of this chat reads.
        projectRoot === null ? null : api.setProjectRoot(projectRoot),
        // Restores this conversation's own checkout (primary or worktree) —
        // separate from the global `project_root` above, which only drives
        // the file tree / terminal's "focused" project. See `BranchBar`.
        api.setConversationRoot(id, projectRoot, checkoutPath),
        needsHistoryPrefetch(id)
          ? prefetchConversationHistory(id, PRESS_REUSE_MS).catch(() => {})
          : null,
      ]);
    } catch (e) {
      if (token === latestSwitchToken) set({ switchingTo: null });
      throw e;
    }
    // Opening stamps the project's `last_opened_at` — the sidebar's recency.
    if (projectRoot !== null) invalidateProjects();
    // A newer switch (another click, or `startNewConversation`) started
    // while this one was awaiting the backend round trip — let it win
    // instead of overwriting whatever it already committed.
    if (token !== latestSwitchToken) {
      forgetPrefetchedConversationHistory(id);
      return;
    }

    // Read fresh, not before the `await` above — otherwise this could be
    // stamping a panel-state snapshot for a `prevSessionId` that's already
    // stale by the time it's actually written.
    const prevSessionId = get().activeSessionId;
    const prevPanelTabs = get().panelTabs;
    const prevActivePanelTabId = get().activePanelTabId;
    const prevChatTabs = get().chatTabs;
    const prevActiveChatTabId = get().activeChatTabId;

    // A project's board chat always has its chat tab (`withProjectChatTab`).
    const saved = {
      panel: get().panelStateByConversation[id],
      chat: get().chatStateByConversation[id],
    };
    const { panel: restored, chat: restoredChat } =
      conversation.role === "project"
        ? withProjectChatTab(saved.panel, saved.chat)
        : saved;
    const restoredActiveFile = [
      restored?.panelTabs.find((t) => t.id === restored.activePanelTabId),
      restoredChat?.chatTabs.find((t) => t.id === restoredChat.activeChatTabId),
    ].find((t) => t?.kind === "file");

    set((s) => {
      const panelStateByConversation = { ...s.panelStateByConversation };
      const chatStateByConversation = { ...s.chatStateByConversation };
      const checkoutPathBySession = {
        ...s.checkoutPathBySession,
        [id]: checkoutPath,
      };
      if (
        prevSessionId &&
        getConversations().some((c) => c.id === prevSessionId)
      ) {
        panelStateByConversation[prevSessionId] = {
          panelTabs: prevPanelTabs,
          activePanelTabId: prevActivePanelTabId,
          sidePanelOpen: get().sidePanelOpen,
          rightPanelWidth: get().rightPanelWidth,
        };
        chatStateByConversation[prevSessionId] = {
          chatTabs: prevChatTabs,
          activeChatTabId: prevActiveChatTabId,
        };
      }
      return {
        projectRoot,
        projectId,
        activeSessionId: id,
        rememberedDraftWorktree:
          s.rememberedDraftWorktree?.projectRoot === projectRoot
            ? s.rememberedDraftWorktree
            : null,
        switchingTo: null,
        keptChats: [id, ...s.keptChats.filter((k) => k !== id)].slice(
          0,
          KEPT_CHATS,
        ),
        draft: null,
        viewEpoch: s.viewEpoch + 1,
        checkoutPathBySession,
        openFiles: [],
        activePath: restoredActiveFile?.path ?? null,
        panelTabs: restored?.panelTabs ?? [],
        activePanelTabId: restored?.activePanelTabId ?? null,
        sidePanelOpen: restored?.sidePanelOpen ?? s.defaultSidePanelOpen,
        rightPanelWidth: restored?.rightPanelWidth ?? s.defaultRightPanelWidth,
        panelStateByConversation,
        chatTabs: restoredChat?.chatTabs ?? [PRIMARY_CHAT_TAB],
        activeChatTabId: restoredChat?.activeChatTabId ?? "primary",
        chatStateByConversation,
      };
    });
    localStorage.setItem(LS_KEYS.lastActiveConversation, id);
    // An unsent new thread's tabs aren't kept, so its terminals end here.
    if (!prevSessionId) endTerminalTabs([...prevPanelTabs, ...prevChatTabs]);

    const fileTabs = [
      ...(restored?.panelTabs ?? []),
      ...(restoredChat?.chatTabs ?? []),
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
    const id = await api.openProjectChat(projectRoot);
    if (!getConversations().some((c) => c.id === id)) {
      await refreshConversations();
    }
    await get().openConversation(id);
  },

  // Shows a new thread for `projectRoot` — nothing is created for it (see
  // `NewThreadDraft`). Its backend/model choice and permission mode start
  // from that project's most-recently-used conversation (if any), so a new
  // thread in a project you've already talked to starts from the same
  // settings instead of the app's global default, unless Settings > Chat sets a
  // task/normal chat default, which then wins. Set before
  // `ChatPanel`/`useChatSession` mount and read it via their lazy
  // `useState` initializers.
  startNewConversation: async (projectRoot) => {
    const prior = [...getConversations()]
      .filter((c) => c.projectRoot === projectRoot)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    // Settings > Chat's task/normal chat defaults come first; the last chat's
    // picks only fill what they leave unset. Permission is always theirs.
    const p = getPreferences();
    const carried = prior ? get().conversationBackend[prior.id] : undefined;
    let selection: ConversationBackendSelection | null = null;
    if (!p.taskChatDefaultBackend && carried) {
      selection = {
        ...carried,
        model: p.taskChatDefaultModel || carried.model,
        effort: p.taskChatDefaultEffort || carried.effort,
        agentMode: p.taskChatDefaultAgentMode || carried.agentMode,
      };
    }
    const token = ++latestSwitchToken;
    const projectId =
      projectRoot === null ? null : await api.setProjectRoot(projectRoot);
    // Opening stamps the project's `last_opened_at` — the sidebar's recency.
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
      worktreePath ?? projectRoot ?? (await loadChatsRoot()),
    );
    // See `openConversation`'s identical guard — a newer switch already won.
    if (token !== latestSwitchToken) return;

    const prevSessionId = get().activeSessionId;
    const prevPanelTabs = get().panelTabs;
    const prevActivePanelTabId = get().activePanelTabId;
    const prevChatTabs = get().chatTabs;
    const prevActiveChatTabId = get().activeChatTabId;

    set((s) => {
      const panelStateByConversation = { ...s.panelStateByConversation };
      const chatStateByConversation = { ...s.chatStateByConversation };
      if (
        prevSessionId &&
        getConversations().some((c) => c.id === prevSessionId)
      ) {
        panelStateByConversation[prevSessionId] = {
          panelTabs: prevPanelTabs,
          activePanelTabId: prevActivePanelTabId,
          sidePanelOpen: get().sidePanelOpen,
          rightPanelWidth: get().rightPanelWidth,
        };
        chatStateByConversation[prevSessionId] = {
          chatTabs: prevChatTabs,
          activeChatTabId: prevActiveChatTabId,
        };
      }
      return {
        projectRoot,
        projectId,
        activeSessionId: null,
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
        panelStateByConversation,
        chatTabs: [PRIMARY_CHAT_TAB],
        activeChatTabId: "primary",
        chatStateByConversation,
      };
    });
    localStorage.removeItem(LS_KEYS.lastActiveConversation);
    // An unsent new thread's tabs aren't kept, so its terminals end here.
    if (!prevSessionId) endTerminalTabs([...prevPanelTabs, ...prevChatTabs]);
  },

  startNewChat: () => get().startNewConversation(null),

  handleConversationAttached: async ({ conversationId, projectRoot }) => {
    set((s) => {
      if (s.recentProjects.some((p) => p.path === projectRoot)) return s;
      const name =
        projectRoot.split(/[\\/]/).filter(Boolean).pop() ?? projectRoot;
      const recentProjects = [...s.recentProjects, { path: projectRoot, name }];
      localStorageJson.write(LS_KEYS.recentProjects, recentProjects);
      return { recentProjects };
    });
    // Moves the row in the sidebar now rather than on the refetch.
    patchConversation(conversationId, (c) => ({
      ...c,
      projectRoot,
      worktreePath: null,
    }));
    set((s) => ({
      checkoutPathBySession: {
        ...s.checkoutPathBySession,
        [conversationId]: projectRoot,
      },
    }));
    // Attaching stamped the project's `last_opened_at`, like opening it.
    invalidateProjects();
    await refreshConversations();
    if (get().activeSessionId !== conversationId) return;
    const projectId = await api.setProjectRoot(projectRoot);
    // Rust already moved the chat's checkout; this points the file tree
    // and terminal at it too. Same cwd, so its connection is left alone.
    await api.setConversationRoot(conversationId, projectRoot, projectRoot);
    if (get().activeSessionId !== conversationId) return;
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
      activeSessionId: id,
      draft: null,
      rememberedDraftWorktree: null,
      conversationBackend: draft.selection
        ? { ...s.conversationBackend, [id]: draft.selection }
        : s.conversationBackend,
      permissionMode: draft.permissionMode
        ? { ...s.permissionMode, [id]: draft.permissionMode }
        : s.permissionMode,
    }));
    get().markConversationStarted(id, draft.projectRoot, draft.worktreePath);
    return id;
  },

  // Optimistic insert the moment a new thread's first message is actually
  // sent (via `promoteDraft`, before the backend round trip) — this is what
  // lists it in the sidebar without waiting on anything async. No-op if
  // already present.
  markConversationStarted: (id, projectRoot, worktreePath = null) => {
    const alreadyListed = getConversations().some((c) => c.id === id);
    if (!alreadyListed) {
      const { projectRoot: currentRoot, projectId: currentProjectId } = get();
      insertConversation({
        id,
        projectRoot,
        // Mirrors what the backend stamps this row with (see
        // `db::upsert_conversation`'s `ensure_project_connection`) —
        // the id of the project this thread was started in, which is
        // the open one. Left null (until the next
        // `loadAllConversations` reconciles it) in the unexpected case
        // where it isn't, rather than guessing a wrong id.
        projectId: currentRoot === projectRoot ? currentProjectId : null,
        title: null,
        updatedAt: nowSeconds(),
        lastReplyAt: null,
        done: false,
        // Not yet known — this placeholder row is only for the sidebar
        // list; `conversationBackend`/`permissionMode` (seeded from the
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
        checkoutPathBySession: {
          ...s.checkoutPathBySession,
          [id]: worktreePath ?? projectRoot ?? getChatsRoot(),
        },
      }));
    }
    // Catches any tabs opened while this was still a new thread —
    // `persistActiveSessionTabState` skipped them until now, since there
    // was no id to save them under.
    get().persistActiveSessionTabState();
    if (get().activeSessionId === id) {
      localStorage.setItem(LS_KEYS.lastActiveConversation, id);
    }
    // This conversation just became real — persist the picks it carried
    // over from its draft. Only on the transition itself: an
    // already-listed conversation is a no-op above.
    if (!alreadyListed) {
      const backend = get().conversationBackend[id];
      if (backend) get().setConversationBackend(id, backend);
      const mode = get().permissionMode[id];
      if (mode) get().setPermissionMode(id, mode);
    }
  },

  touchConversationActivity: (id) =>
    patchConversation(id, (c) => ({ ...c, updatedAt: nowSeconds() })),

  setConversationTitle: (id, title) =>
    patchConversation(id, (c) => ({ ...c, title })),

  // Reopening is optimistic. Completion waits for the backend so a task
  // chat cannot appear done before its task is finished.
  setConversationDone: async (id, done) => {
    const before = getConversations().find((c) => c.id === id)?.done;
    if (!done) patchConversation(id, (c) => ({ ...c, done }));
    try {
      const result = await api.setConversationDone(id, done);
      if (result.outcome === "needsConfirmation") {
        throw new Error("Finishing this task requires worktree confirmation");
      }
      if (done) patchConversation(id, (c) => ({ ...c, done }));
    } catch (e) {
      if (before !== undefined) {
        patchConversation(id, (c) => ({ ...c, done: before }));
      }
      throw e;
    }
  },

  // Removes a conversation for good — the backend cascades its own
  // messages/title/backend/permission-mode/ACP-session rows *and* every
  // sub-agent it spawned (sub-agents are scoped to whichever conversation
  // spawned them — see `db::delete_conversation`'s doc comment). This
  // mirrors that on the frontend: drops the now-stale in-memory entries in
  // `conversationBackend`/`permissionMode` and panel-/chat-tab state (both
  // in-memory and its disk-persisted entry) this id will never use again,
  // its chat draft and draft review comments, and any sub-agent bookkeeping (cached list/
  // `subAgentThreads`/their
  // `chatTabs`) via the same `clearSubAgentTasksForParent` action `/clear`
  // already uses.
  deleteConversation: async (id) => {
    const conversation = getConversations().find((c) => c.id === id);
    await api.deleteConversation(id);
    get().clearSubAgentTasksForParent(id);
    get().forgetConversationBackend(id);
    get().forgetPermissionMode(id);
    get().forgetConversationPanelState(id);
    get().clearReviewComments(id);
    try {
      localStorage.removeItem(chatDraftKey(id));
    } catch {
      // Best-effort, same as the draft read/write sites in ChatPanel.tsx.
    }
    removeConversation(id);
    if (localStorage.getItem(LS_KEYS.lastActiveConversation) === id) {
      localStorage.removeItem(LS_KEYS.lastActiveConversation);
    }
    set((s) => {
      const checkoutPathBySession = { ...s.checkoutPathBySession };
      delete checkoutPathBySession[id];
      return { checkoutPathBySession };
    });
    if (get().activeSessionId === id && conversation) {
      await get().startNewConversation(conversation.projectRoot);
    }
  },
});
