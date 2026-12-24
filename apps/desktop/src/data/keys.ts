// Every React Query key in the app, in one place. A key's params must be
// exactly its queryFn's inputs, so keep the two in step when editing either.
//
// Convention for anything that belongs to a single thread: put it
// under `["thread", id, ...]` so deleting the thread is one
// `removeQueries({ queryKey: ["thread", id] })` prefix sweep. Add those
// keys here when their queries land (see PLAN.md).
export const qk = {
  acpCatalog: ["acp-agent-catalog"] as const,
  // Each agent's last account-quota snapshot (`data/usage.ts`).
  quotaSnapshots: ["usage", "quota"] as const,
  // Turn totals in a period, for Settings > Usage (`data/usage.ts`).
  usageReport: (from: number, to: number) =>
    ["usage", "report", from, to] as const,
  // A thread's own spend, each sub-agent's and theirs (`data/usage.ts`).
  ownerUsage: (ownerId: string) => ["usage", "owner", ownerId] as const,
  actions: (checkoutPath: string | null) => ["actions", checkoutPath] as const,
  // What a fresh thread in this checkout starts with (AGENTS.md, memory,
  // skills, Actions) — the new-thread screen's "starts with" row.
  startingContext: (checkoutPath: string | null) =>
    ["starting-context", checkoutPath] as const,
  // Every top-level thread across every known project — see
  // `src/data/threads.ts`. `useThreadSummary(id)` selects from this
  // same query rather than a second fetch, so there is no separate
  // `["thread", id]` key yet (see PLAN.md's Phase 3 note on this).
  threads: ["threads", "list"] as const,
  // The `@` picker's threads in one thread: its project's threads and its own
  // side threads (`data/threads.ts`'s `useMentionThreads`). Under
  // `threadsAll`, so `thread://changed` refreshes it with the list.
  mentionThreads: (threadId: string) =>
    ["threads", "mention", threadId] as const,
  // One thread's row by id, hidden or not (`useThreadRow`): a side thread's,
  // which the list leaves out. Under `threadsAll` too.
  threadRow: (threadId: string) => ["threads", "row", threadId] as const,
  threadsAll: ["threads"] as const,
  // Under the owner's `["thread", id]` prefix, so clearing/deleting
  // the owner can sweep it with the rest of that thread's data.
  subAgents: (ownerId: string) => ["thread", ownerId, "sub-agents"] as const,
  // One sub-agent by its own id, for a chip naming it (`useSubAgent`). Its
  // own prefix, so every one can be invalidated at once.
  subAgent: (subThreadId: string) => ["sub-agent", subThreadId] as const,
  subAgentAll: ["sub-agent"] as const,
  // The one sub-agent an agent reply's `@thread:<handle>` names, by its id's
  // start (`useSubAgentByHandle`). Under `subAgentAll`, so deleting threads
  // refreshes it too.
  subAgentByHandle: (handle: string) =>
    ["sub-agent", "handle", handle.toLowerCase()] as const,
  // The agents' background terminals listed under a thread (`bg_terminals.rs`).
  bgTerminals: (ownerId: string) =>
    ["thread", ownerId, "bg-terminals"] as const,
  // How many sub-agents and background terminals run under each thread
  // (`data/runningUnder.ts`), for the nav panel.
  runningUnderThreads: ["running-under-threads"] as const,
  // What the thread's live ACP connection offers — see
  // `src/data/acpSessionOptions.ts`.
  acpSessionOptions: (threadId: string) =>
    ["thread", threadId, "acp-options"] as const,
  // A thread's saved transcript, prefetched while switching to it —
  // see `src/data/threadHistory.ts`.
  // Its message queue (`data/queuedMessages.ts`).
  queuedMessages: (threadId: string) => ["thread", threadId, "queue"] as const,
  threadHistory: (threadId: string) => ["thread", threadId, "history"] as const,
  // The last agent reply in a task's thread, for its details dialog
  // (`TaskDetailsDialog`). Separate from `threadHistory`, which the
  // thread consumes and drops.
  taskLastReply: (threadId: string) =>
    ["thread", threadId, "last-reply"] as const,
  // One project's board — tasks, epics and settings (`data/board.ts`). Under
  // `boardOf(projectRoot)` so a `board://changed` for that project
  // invalidates both the recent-Done and the full-Done variants.
  boardOf: (projectRoot: string) => ["board", projectRoot] as const,
  board: (projectRoot: string, includeOlderDone: boolean) =>
    ["board", projectRoot, includeOlderDone] as const,
  // Per-column counts for every project's board — the nav panel's Project
  // boards rows.
  boardSummaries: ["board-summaries"] as const,
  // Prefix of every `fsDir` key — for predicate-based invalidation.
  fsDirs: ["fs-dir"] as const,
  // The path slot is always a real absolute path (the checkout root listing
  // uses `checkoutPath` itself) so `fs://changed` payloads can match it.
  fsDir: (checkoutPath: string, path?: string) =>
    ["fs-dir", checkoutPath, path ?? checkoutPath] as const,
  // The Files tab's search results. Not under `fsDirs`: `fs://changed`
  // names directories, and a search spans the whole checkout.
  fileSearch: (checkoutPath: string, query: string) =>
    ["file-search", checkoutPath, query] as const,
  // A project's icon as a `data:` URL (`useProjectIcon`), by root and the
  // icon's path, so finding another icon reads the new one.
  projectIcon: (projectRoot: string, iconPath: string) =>
    ["project-icon", projectRoot, iconPath] as const,
  // The composer's `@` picker (`search_mentions`).
  mentionSearch: (checkoutPath: string, query: string) =>
    ["mention-search", checkoutPath, query] as const,
  generating: (threadId: string) => ["generating", threadId] as const,
  gitBranch: (path: string) => ["git-branch", path] as const,
  // Prefix of every `gitStatus` key — a turn ending refreshes them all.
  gitStatuses: ["git-status"] as const,
  // The Files tab's per-file git status (`git_status`).
  gitStatus: (checkoutPath: string) => ["git-status", checkoutPath] as const,
  // The Diff tab's diffs, every source of one checkout under one prefix so
  // the git-status triggers refresh them together.
  gitDiffs: ["git-diff"] as const,
  gitDiffsOf: (checkoutPath: string) => ["git-diff", checkoutPath] as const,
  gitDiff: (checkoutPath: string, source: string) =>
    ["git-diff", checkoutPath, source] as const,
  // A commented file's text, to place its comments in the diff; under the same
  // prefix, so both are read again together.
  gitDiffText: (checkoutPath: string, path: string) =>
    ["git-diff", checkoutPath, "text", path] as const,
  preferences: ["preferences"] as const,
  // Every project row in the database with its `lastOpenedAt` — the
  // nav panel's recency (`data/projects.ts`).
  projects: ["projects"] as const,
  // Agent CLIs found on PATH (`detect_agent_clis`).
  agentClis: ["agent-clis"] as const,
  // Everything cached about one backend (its registry id) sits under this
  // prefix, so editing or deleting it is one invalidate/remove.
  // The backend registry (`data/backends.ts`) — every configured backend.
  backends: ["backends"] as const,
  backend: (id: string) => ["backend", id] as const,
  backendHealth: (id: string) => ["backend", id, "health"] as const,
  backendModels: (id: string) => ["backend", id, "models"] as const,
  modelVision: (id: string, model: string) =>
    ["backend", id, "vision", model] as const,
  // Settings > Connectivity (`data/remote.ts`).
  remoteStatus: ["remote-status"] as const,
  systemFonts: ["system-fonts"] as const,
  // Whether this build has the browser tab (`data/browser.ts`).
  browserSupported: ["browser-supported"] as const,
};
