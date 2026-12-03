// Every localStorage key ai-leash writes, gathered in one place so a key
// string is only ever spelled out once. Pair with `localStorageJson.ts`'s
// read/write wrapper for anything storing JSON rather than a raw string.
export const LS_KEYS = {
  // Legacy backend settings, moved to Rust's `backends.json` — only read
  // once, by `bootBackends` (`data/backends.ts`), never written.
  defaultBackend: "ai-leash:defaultBackend",
  agentBackend: "ai-leash:agentBackend",
  providerConfig: "ai-leash:providerConfig",
  lastModel: "ai-leash:lastModel",
  // Legacy, pre-DB-column keys (per-conversation backend/model and
  // Ask/Bypass choice moved into `conversations` — see
  // `selectionSlice.hydrateConversationBackendFromRows`/
  // `permissionSlice.hydratePermissionModeFromRows`) — only ever read once,
  // for migration, never written.
  conversationBackend: "ai-leash:conversationBackend",
  permissionMode: "ai-leash:permissionMode",
  recentProjects: "ai-leash:recentProjects",
  // Legacy, pre-multi-project-sidebar key — only ever read once, for
  // migration into `recentProjects` (see `projectSlice.ts`), never written.
  lastProjectRoot: "ai-leash:lastProjectRoot",
  // The Sanrio-style colour character picked in Settings > Character.
  character: "ai-leash:character",
  characterArtworkPrefix: "ai-leash:character-artwork:",
  leftBarWidth: "ai-leash:leftBarWidth",
  // Which of the left sidebar's groups are folded: the project roots whose
  // group is collapsed, and whether Done is open — see `sidebarSlice.ts`.
  sidebarGroups: "ai-leash:sidebarGroups",
  // Collapsed epic swimlanes on the board, as `${projectRoot}\n${epic id
  // or "none"}` entries — see `features/board/BoardView.tsx`.
  boardCollapsedLanes: "ai-leash:boardCollapsedLanes",
  // Each project's board epic filter, Group by epic and whether the Done
  // column is expanded (stored as `showDone`), keyed by project root — see `features/board/useBoardViewPrefs.ts`.
  boardViewPrefs: "ai-leash:boardViewPrefs",
  // Default right-panel width for conversations without saved state.
  rightPanelWidth: "ai-leash:rightPanelWidth",
  // The Preview/Source switch last picked on a Markdown file: how the next
  // one opens — see `projectSlice.ts`'s `defaultFileViewMode`.
  fileViewMode: "ai-leash:fileViewMode",
  // Default side-panel visibility for conversations without saved state —
  // see `panelSlice.ts`'s `sidePanelOpen`.
  sidePanelOpen: "ai-leash:sidePanelOpen",
  // The conversation that was active when the app last switched views —
  // see `conversationSlice.initializeStartupSession`.
  lastActiveConversation: "ai-leash:lastActiveConversation",
  // Per-session draft text — not a standalone key, see `chatDraftKey` in
  // `chatDraft.ts` for how a session id is appended to this.
  chatDraftPrefix: "ai-leash:chatDraft:",
  // The text in the unsent new-thread composer, which has no session id yet.
  newThreadDraft: "ai-leash:newThreadDraft",
  // Draft review comments on file lines, keyed by conversation id — see
  // `store/reviewSlice.ts`.
  reviewComments: "ai-leash:reviewComments",
  // Per-conversation side-area and centre-area open-tab (`WorkspaceTab`)
  // state, keyed by conversation id — see `panelSlice.ts`'s
  // `persistActiveSessionTabState`. Only ever written for conversations that
  // have actually been sent (listed in `conversations`); a new, unsent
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

export function rightPanelWidthStorageKey(sessionId: string | null): string {
  return sessionId
    ? `${LS_KEYS.rightPanelWidth}:${sessionId}`
    : LS_KEYS.rightPanelWidth;
}
