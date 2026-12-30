// Every localStorage key ai-leash writes, gathered in one place so a key
// string is only ever spelled out once. Pair with `localStorageJson.ts`'s
// read/write wrapper for anything storing JSON rather than a raw string.
// Some key strings still carry the names from before the rename to
// threads (`conversationBackend`, `leftBarWidth`, `sidebarGroups`,
// `lastActiveConversation`, `chatDraft:`) so values already stored keep
// working; only the constants were renamed.
export const LS_KEYS = {
  // Legacy backend settings, moved to Rust's `backends.json` — only read
  // once, by `bootAgentSettings` (`data/agentSettings.ts`), never written.
  defaultBackend: "ai-leash:defaultBackend",
  agentBackend: "ai-leash:agentBackend",
  providerConfig: "ai-leash:providerConfig",
  lastModel: "ai-leash:lastModel",
  // Legacy, pre-DB-column keys (each thread's backend/model and Ask/Bypass
  // choice, now its row's `pick`) — only ever read once, by
  // `selectionSlice.importOldPicks`, never written.
  backendByThread: "ai-leash:conversationBackend",
  permissionMode: "ai-leash:permissionMode",
  // The project list up to 0.2: only read once, by `bootProjects`
  // (`data/projects.ts`), which hands it to the host.
  oldRecentProjects: "ai-leash:recentProjects",
  navPanelWidth: "ai-leash:leftBarWidth",
  // Legacy: the character picked in Settings > Sanrio before the backend
  // kept it (`crates/core/src/character.rs`); read once by `bootCharacter`.
  character: "ai-leash:character",
  // A character's own image (Settings > Sanrio), as a data URL, per id.
  characterArtworkPrefix: "ai-leash:character-artwork:",
  // The Diff tab's last-picked source (`features/diff/DiffTab.tsx`).
  diffSource: "ai-leash:diffSource",
  // Which of the nav panel's groups are folded: the project roots whose
  // group is collapsed, and whether Done is open — see `navPanelSlice.ts`.
  navPanelGroups: "ai-leash:sidebarGroups",
  // Collapsed epic swimlanes on the board, as `${projectRoot}\n${epic id
  // or "none"}` entries — see `features/board/useCollapsedLanes.ts`.
  boardCollapsedLanes: "ai-leash:boardCollapsedLanes",
  // Each project's board epic filter, Group by epic, sort and which of
  // Backlog and Done are open, keyed by project root — see `features/board/useBoardViewPrefs.ts`.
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
  // What's in each message box, until the host has it and as a copy after
  // that: not a standalone key, the box comes after it (`data/drafts.ts`).
  draftPrefix: "ai-leash:draft:",
  // The drafts' text up to 0.2, a thread's by its id and one for the next new
  // thread: each is only read once, by `data/drafts.ts`.
  oldThreadDraftPrefix: "ai-leash:chatDraft:",
  oldNewThreadDraft: "ai-leash:newThreadDraft",
  // The draft review comments up to 0.2, by thread id: only read once, by
  // `importOldReviewComments` (`data/review.ts`), which hands them to the host.
  oldReviewComments: "ai-leash:reviewComments",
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
