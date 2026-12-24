// Every localStorage key ai-leash writes, gathered in one place so a key
// string is only ever spelled out once. Pair with `localStorageJson.ts`'s
// read/write wrapper for anything storing JSON rather than a raw string.
// Some key strings still carry the names from before the rename to
// threads (`conversationBackend`, `leftBarWidth`, `sidebarGroups`,
// `lastActiveConversation`, `chatDraft:`) so values already stored keep
// working; only the constants were renamed.
export const LS_KEYS = {
  // Legacy backend settings, moved to Rust's `backends.json` — only read
  // once, by `bootBackends` (`data/backends.ts`), never written.
  defaultBackend: "ai-leash:defaultBackend",
  agentBackend: "ai-leash:agentBackend",
  providerConfig: "ai-leash:providerConfig",
  lastModel: "ai-leash:lastModel",
  // Legacy, pre-DB-column keys (per-thread backend/model and
  // Ask/Bypass choice moved into `threads` — see
  // `selectionSlice.hydrateThreadBackendFromRows`/
  // `permissionSlice.hydratePermissionModeFromRows`) — only ever read once,
  // for migration, never written.
  backendByThread: "ai-leash:conversationBackend",
  permissionMode: "ai-leash:permissionMode",
  recentProjects: "ai-leash:recentProjects",
  // Legacy, pre-multi-project nav panel key — only ever read once, for
  // migration into `recentProjects` (see `projectSlice.ts`), never written.
  lastProjectRoot: "ai-leash:lastProjectRoot",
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
  // Per-thread draft text — not a standalone key, see `threadDraftKey` in
  // `threadDraft.ts` for how a thread id is appended to this.
  threadDraftPrefix: "ai-leash:chatDraft:",
  // The text in the unsent new-thread composer, which has no thread id yet.
  newThreadDraft: "ai-leash:newThreadDraft",
  // Draft review comments on file lines, keyed by thread id — see
  // `store/reviewSlice.ts`.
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
