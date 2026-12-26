import type {
  AgentList,
  ComposerEvent,
  ComposerState,
  HostTopics,
  Project,
  SubAgent,
  ThreadsEvent,
} from "@ai-leash/core/types";
import {
  type KnownThreads,
  knownThreads,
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

/** The agents a thread can be given. */
export const AGENTS = kept<"agents", AgentList>("agents", {
  begin: (state) => state,
  next: (list, events) =>
    events.findLast((e) => e.type === "changed")?.list ?? list,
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
