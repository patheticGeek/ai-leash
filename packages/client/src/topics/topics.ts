import type {
  Action,
  AgentList,
  AgentQuota,
  BackgroundTerminal,
  Board,
  BoardSummary,
  Checkout,
  ComposerEvent,
  ComposerState,
  HostPreferences,
  HostTopics,
  Project,
  ReviewComment,
  SubAgent,
  TerminalEntry,
  ThreadsEvent,
} from "@ai-leash/core/types";
import {
  type KnownThreads,
  knownThreads,
  withQuota,
  withThreadsEvents,
} from "@ai-leash/core/workspace";

type TopicName = keyof HostTopics;

/** What's kept of a topic: how it starts, and what each event makes of it. */
export interface KeptTopic<Name extends TopicName, Value> {
  name: Name;
  begin: (state: HostTopics[Name]["state"], before?: Value) => Value;
  next: (value: Value, events: HostTopics[Name]["event"][]) => Value;
}

const kept = <Name extends TopicName, Value>(
  name: Name,
  topic: Omit<KeptTopic<Name, Value>, "name">,
): KeptTopic<Name, Value> => ({ name, ...topic });

export const THREADS = kept<"threads", KnownThreads>("threads", {
  begin: knownThreads,
  next: (known, events: ThreadsEvent[]) => withThreadsEvents(known, events),
});

/** In the user's order. */
export const PROJECTS = kept<"projects", Project[]>("projects", {
  begin: (state) => state.projects,
  next: (projects, events) =>
    events.findLast((e) => e.type === "changed")?.projects ?? projects,
});

/** Those a thread started, the latest first. */
export const SUB_AGENTS = kept<"sub_agents", SubAgent[]>("sub_agents", {
  begin: (state) => state.subAgents,
  next: (subAgents, events) =>
    events.findLast((e) => e.type === "changed")?.subAgents ?? subAgents,
});

/** The background terminals agents started in a thread, its sub-agents' too,
 * the latest first. */
export const BACKGROUND_TERMINALS = kept<
  "background_terminals",
  BackgroundTerminal[]
>("background_terminals", {
  begin: (state) => state.terminals,
  next: (terminals, events) =>
    events.findLast((e) => e.type === "changed")?.terminals ?? terminals,
});

/** The user's shells, whoever opened them: a checkout's, or all there are. */
export const TERMINALS = kept<"terminals", TerminalEntry[]>("terminals", {
  begin: (state) => state.terminals,
  next: (terminals, events) =>
    events.findLast((e) => e.type === "changed")?.terminals ?? terminals,
});

/** A checkout's Actions, in the order they were added. */
export const ACTIONS = kept<"actions", Action[]>("actions", {
  begin: (state) => state.actions,
  next: (actions, events) =>
    events.findLast((e) => e.type === "changed")?.actions ?? actions,
});

/** The computer's preferences. */
export const PREFERENCES = kept<"preferences", HostPreferences>("preferences", {
  begin: (state) => state,
  next: (preferences, events) =>
    events.findLast((e) => e.type === "changed")?.preferences ?? preferences,
});

/** A project's board. */
export const BOARD = kept<"board", Board>("board", {
  begin: (state) => state,
  next: (board, events) =>
    events.findLast((e) => e.type === "changed")?.board ?? board,
});

/** How many tasks each project that has any has, by column. */
export const BOARDS = kept<"boards", BoardSummary[]>("boards", {
  begin: (state) => state.boards,
  next: (boards, events) =>
    events.findLast((e) => e.type === "changed")?.boards ?? boards,
});

/** The agents a thread can be given. */
export const AGENTS = kept<"agents", AgentList>("agents", {
  begin: (state) => state,
  next: (list, events) =>
    events.findLast((e) => e.type === "changed")?.list ?? list,
});

/** How much of its limits each agent's account has used, by the agent's name. */
export const QUOTAS = kept<"usage", AgentQuota[]>("usage", {
  begin: (state) => state.quotas,
  next: (quotas, events) =>
    events.reduce(
      (all, e) => (e.type === "quota" ? withQuota(all, e.quota) : all),
      quotas,
    ),
});

function composerWith(state: ComposerState, event: ComposerEvent) {
  switch (event.type) {
    case "options":
      return { ...state, options: event.options };
    case "queue":
      return { ...state, queue: event.queue };
    default:
      return state;
  }
}

/** Who answers in a message box, what can be picked there, and what's queued. */
export const COMPOSER = kept<"composer", ComposerState>("composer", {
  begin: (state) => state,
  next: (state, events) => events.reduce(composerWith, state),
});

/** A checkout, and how often something in it may have changed since it's been
 * followed: what was read of it is read again then. */
export const CHECKOUT = kept<
  "checkout",
  { checkout: Checkout; changes: number }
>("checkout", {
  begin: (checkout, before) => ({
    checkout,
    // Anything may have changed while nothing was told.
    changes: before ? before.changes + 1 : 0,
  }),
  next: (held, events) =>
    events.reduce(({ checkout, changes }, event) => {
      if (event.type === "git") {
        return { checkout: event.checkout, changes: changes + 1 };
      }
      return event.type === "files"
        ? { checkout, changes: changes + 1 }
        : { checkout, changes };
    }, held),
});

/** The comments that wait to be sent to a thread's agent, in the order they
 * were left. */
export const REVIEW_COMMENTS = kept<"review_comments", ReviewComment[]>(
  "review_comments",
  {
    begin: (state) => state.comments,
    next: (comments, events) =>
      events.findLast((e) => e.type === "changed")?.comments ?? comments,
  },
);
