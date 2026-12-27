import type {
  CheckoutRef,
  MentionableThreadsParams,
} from "@ai-leash/core/types";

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
  startingContext: (checkout: CheckoutRef) =>
    ["starting-context", checkout] as const,
  // Every thread the host told of (`data/threads.ts`), which nothing fetches.
  threads: ["threads"] as const,
  // The `@` picker's threads (`useMentionThreads`).
  mentionThreads: (params: MentionableThreadsParams) =>
    ["mention-threads", params] as const,
  // One that isn't among them, or a sub-agent, by its id or that id's start
  // (`useFoundThread`).
  foundThread: (handle: string) =>
    ["found-thread", handle.toLowerCase()] as const,
  // Under the owner's `["thread", id]` prefix, so clearing/deleting
  // the owner can sweep it with the rest of that thread's data.
  subAgents: (ownerId: string) => ["thread", ownerId, "sub-agents"] as const,
  // The agents' background terminals listed under a thread (`bg_terminals.rs`).
  bgTerminals: (ownerId: string) =>
    ["thread", ownerId, "bg-terminals"] as const,
  // What the thread's live ACP connection offers — see
  // `src/data/acpSessionOptions.ts`.
  acpSessionOptions: (threadId: string) =>
    ["thread", threadId, "acp-options"] as const,
  // Its message queue (`data/queuedMessages.ts`).
  queuedMessages: (threadId: string) => ["thread", threadId, "queue"] as const,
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
  // A project's icon as a `data:` URL (`useProjectIcon`), by its id and the
  // icon's path, so finding another icon reads the new one.
  projectIcon: (projectId: string, iconPath: string) =>
    ["project-icon", projectId, iconPath] as const,
  // The composer's `@` picker (`search_mentions`).
  mentionSearch: (checkoutPath: string, query: string) =>
    ["mention-search", checkoutPath, query] as const,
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
