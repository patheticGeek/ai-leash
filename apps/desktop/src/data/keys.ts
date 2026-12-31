import type {
  CheckoutRef,
  ComposerParams,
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
  // The agents and what they offer, as the host tells of them
  // (`data/agents.ts`), which nothing fetches.
  agents: ["agents"] as const,
  // What each agent last said of its account's quota (`data/usage.ts`), which
  // nothing fetches.
  quotas: ["usage", "quota"] as const,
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
  // The user's shells in a checkout, on every device (`data/terminals.ts`).
  terminals: (checkout: CheckoutRef) => ["terminals", checkout] as const,
  // A thread's message box, or a new one's (`data/composer.ts`), which nothing
  // fetches.
  composer: (params: ComposerParams) =>
    ["thread", params.threadId ?? null, "composer", params] as const,
  // One project's board, with and without its older done tasks, as the host
  // tells of it (`data/board.ts`), which nothing fetches.
  boardOf: (projectId: string) => ["board", projectId] as const,
  board: (projectId: string, includeOlderDone: boolean) =>
    ["board", projectId, includeOlderDone] as const,
  // One task, with what its board leaves out of it.
  tasks: ["board-task"] as const,
  task: (taskId: string) => ["board-task", taskId] as const,
  foundTask: (handle: string) => ["board-task", "found", handle] as const,
  // Per-column counts of every project's board, which nothing fetches either.
  boardSummaries: ["board-summaries"] as const,
  // A checkout as the host last told of it (`store/shownCheckout.ts`), which
  // nothing fetches.
  checkout: (checkoutPath: string) => ["checkout", checkoutPath] as const,
  // What's in a checkout's folders, each by its path from there on ("" is the
  // checkout itself), as the host tells which changed.
  folders: (checkoutPath: string) => ["folder", checkoutPath] as const,
  folder: (checkoutPath: string, folder: string) =>
    ["folder", checkoutPath, folder] as const,
  // The Files tab's search results. Not under `folders`: a search spans the
  // whole checkout.
  fileSearch: (checkoutPath: string, query: string) =>
    ["file-search", checkoutPath, query] as const,
  // A project's icon as a `data:` URL (`useProjectIcon`), by its id and the
  // icon's path, so finding another icon reads the new one.
  projectIcon: (projectId: string, iconPath: string) =>
    ["project-icon", projectId, iconPath] as const,
  // The `@` picker's files (`useMentionPicker`).
  mentionFiles: (checkout: CheckoutRef, query: string) =>
    ["mention-files", checkout, query] as const,
  // What git says of a checkout, which is read again together.
  git: (checkoutPath: string) => ["git", checkoutPath] as const,
  // The Files tab's markers.
  changes: (checkoutPath: string) => ["git", checkoutPath, "changes"] as const,
  // The Diff tab's files, without their lines.
  reviewFiles: (checkoutPath: string, source: string) =>
    ["git", checkoutPath, "review", source] as const,
  // One's lines, each version of them by what comes after this
  // (`useReviewLines`).
  reviewLines: (checkoutPath: string, source: string, path: string) =>
    ["review-lines", checkoutPath, source, path] as const,
  // A thread's draft review comments (`data/review.ts`), which nothing
  // fetches.
  reviewComments: (threadId: string) =>
    ["thread", threadId, "review-comments"] as const,
  // The computer's and this window's, as they show (`data/preferences.ts`),
  // which nothing fetches.
  preferences: ["preferences"] as const,
  // Every project row in the database with its `lastOpenedAt` — the
  // nav panel's recency (`data/projects.ts`).
  projects: ["projects"] as const,
  // Agent programs found on this computer (`agents.find_programs`).
  agentPrograms: ["agent-programs"] as const,
  // How the agents are set up (`data/agentSettings.ts`).
  agentSettings: ["agent-settings"] as const,
  // Everything asked about one agent sits under this prefix, so editing or
  // deleting it is one invalidate/remove.
  agent: (id: string) => ["agent", id] as const,
  agentReachable: (id: string) => ["agent", id, "reachable"] as const,
  // Whether one of its models takes images (`useSeesImages`).
  seesImages: (id: string, model: string) =>
    ["agent", id, "sees-images", model] as const,
  // Settings > Connectivity (`data/connectivity.ts`), which nothing fetches.
  connectivity: ["connectivity"] as const,
  systemFonts: ["system-fonts"] as const,
  // Whether this build has the browser tab (`data/browser.ts`).
  browserDevices: ["browser-devices"] as const,
  browserProgram: (chosen: string) => ["browser-program", chosen] as const,
};
