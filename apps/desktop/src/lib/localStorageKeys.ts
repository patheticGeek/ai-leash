// Every localStorage key ai-leash writes, gathered in one place so a key
// string is only ever spelled out once. Pair with `localStorageJson.ts`'s
// read/write wrapper for anything storing JSON rather than a raw string.
// Some key strings still carry the names from before the rename to
// threads (`leftBarWidth`, `sidebarGroups`, `lastActiveConversation`) so values
// already stored keep working; only the constants were renamed.
export const LS_KEYS = {
  // Legacy: the projects the user added, which the database has now. Read once,
  // by `loadProjects` (`store/projectSlice.ts`), which hands them over.
  oldRecentProjects: "ai-leash:recentProjects",
  navPanelWidth: "ai-leash:leftBarWidth",
  // The Diff tab's last-picked source (`features/diff/DiffTab.tsx`).
  diffSource: "ai-leash:diffSource",
  // Which of the nav panel's groups are folded: the project roots whose
  // group is collapsed, and whether Done is open — see `navPanelSlice.ts`.
  navPanelGroups: "ai-leash:sidebarGroups",
  // Collapsed epic swimlanes on the board, as `${projectRoot}\n${epic id
  // or "none"}` entries — see `features/board/useCollapsedLanes.ts`.
  boardCollapsedLanes: "ai-leash:boardCollapsedLanes",
  // Each project's board epic filter, Group by epic and whether the Done
  // column is expanded (stored as `showDone`), keyed by project root — see `features/board/useBoardViewPrefs.ts`.
  boardViewPrefs: "ai-leash:boardViewPrefs",
  // Default right-panel width for threads without saved state.
  rightPanelWidth: "ai-leash:rightPanelWidth",
  // The Preview/Source switch last picked on a Markdown file: how the next
  // one opens — see `projectSlice.ts`'s `defaultFileViewMode`.
  fileViewMode: "ai-leash:fileViewMode",
  // Default side-panel visibility for threads without saved state —
  // see `panelSlice.ts`'s `sidePanelOpen`.
  sidePanelOpen: "ai-leash:sidePanelOpen",
  // The thread that was active when the app last switched views —
  // see `threadSlice.initializeStartupThread`.
  lastActiveThread: "ai-leash:lastActiveConversation",
  // This window's copy of each draft, with whose it is behind it
  // (`draftKeyOf` in `@ai-leash/client/drafts`) — see `data/drafts.ts`.
  draftPrefix: "ai-leash:draft:",
  // Legacy: a thread's draft text by its id, and the next new thread's. Read
  // once, by `data/drafts.ts`.
  oldThreadDraftPrefix: "ai-leash:chatDraft:",
  oldNewThreadDraft: "ai-leash:newThreadDraft",
  // Legacy review comments, by thread id: the backend keeps them now. Read once
  // by `importReviewComments` (`data/reviewComments.ts`).
  reviewComments: "ai-leash:reviewComments",
  // Per-thread side-area and centre-area open-tab (`WorkspaceTab`)
  // state, keyed by thread id — see `panelSlice.ts`'s
  // `persistActiveThreadTabState`. Only ever written for threads that
  // have actually been sent (listed in `threads`); a new, unsent
  // thread's tabs live in memory only and are gone on the next restart.
  tabState: "ai-leash:tabState",
  debugPanelWidth: "ai-leash:debugPanelWidth",
  // The rest of the floating ACP Events panel's persisted geometry — see
  // `useFloatingDebugPanel.ts`. `debugPanelWidth` predates it being
  // free-floating (it was docked to the right edge, full height, width-only)
  // and keeps its original key for continuity.
  debugPanelHeight: "ai-leash:debugPanelHeight",
  debugPanelX: "ai-leash:debugPanelX",
  debugPanelY: "ai-leash:debugPanelY",
} as const;

export function rightPanelWidthStorageKey(threadId: string | null): string {
  return threadId
    ? `${LS_KEYS.rightPanelWidth}:${threadId}`
    : LS_KEYS.rightPanelWidth;
}
