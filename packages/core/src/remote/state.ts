import type { HostMethods, HostTopics } from "../types/index.ts";
import type {
  HostMessage,
  RemoteAccess,
  RemoteProject,
  RemotePrompt,
  RemoteThread,
} from "./messages.ts";
import {
  readAccess,
  readProject,
  readPrompts,
  readRemoteState,
  readThread,
} from "./read.ts";

/** What the desktop last said, as the phone holds it. */
export interface RemoteState {
  /** In the nav panel's order. */
  projects: RemoteProject[];
  threads: RemoteThread[];
  /** Oldest first. */
  prompts: RemotePrompt[];
  /** What of the host API (`../host`) it has, by name. Null: none of it, as
   * with a computer from before the host API. */
  methods: string[] | null;
  topics: string[] | null;
  /** What this phone may do with it, as last heard. Anything else is answered
   * with `not_allowed`. */
  access: RemoteAccess;
}

export const EMPTY_REMOTE_STATE: RemoteState = {
  projects: [],
  threads: [],
  prompts: [],
  methods: null,
  topics: null,
  access: { level: "read" },
};

/** Whether the desktop has a method or topic of the host API. Not whether this
 * phone may use it: `access` says that. */
export function supports(
  { methods, topics }: Pick<RemoteState, "methods" | "topics">,
  name: keyof HostMethods | keyof HostTopics,
): boolean {
  return [methods, topics].some((names) => names?.includes(name));
}

/** One this app can show, and so answer. */
export type AnswerablePrompt = Exclude<RemotePrompt, { kind: "unknown" }>;

export const isAnswerable = (
  prompt: RemotePrompt,
): prompt is AnswerablePrompt => prompt.kind !== "unknown";

/** The thread a prompt shows under: a sub-agent's is its owner's. */
export function promptThreadId({ request }: RemotePrompt): string {
  return request.ownerThreadId ?? request.threadId;
}

/** How many threads wait on the user. */
export function waitingCount({
  threads,
  prompts,
}: Pick<RemoteState, "threads" | "prompts">): number {
  const waiting = threads.filter((t) => t.waitingFor).map((t) => t.id);
  return new Set([...waiting, ...prompts.map(promptThreadId)]).size;
}

/**
 * The state after a message. On the phone the connection outlives the page,
 * so there Kotlin does this (`HostState.kt` in `apps/mobile`): change both.
 * A `type` it doesn't know changes nothing.
 */
export function applyHostMessage(
  state: RemoteState,
  message: HostMessage,
): RemoteState {
  switch (message.type) {
    case "welcome": {
      const { methods = null, topics = null } = message;
      const access = readAccess(message.access);
      return { ...state, methods, topics, access };
    }
    case "access":
      return { ...state, access: readAccess(message.access) };
    case "snapshot":
      return readRemoteState({
        ...state,
        projects: message.projects,
        threads: message.threads,
        prompts: message.prompts,
      });
    case "projects":
      return { ...state, projects: message.projects.map(readProject) };
    case "thread": {
      const thread = readThread(message.thread);
      const isKnown = state.threads.some((t) => t.id === thread.id);
      return {
        ...state,
        threads: isKnown
          ? state.threads.map((t) => (t.id === thread.id ? thread : t))
          : [...state.threads, thread],
      };
    }
    case "thread_removed":
      return {
        ...state,
        threads: state.threads.filter((t) => t.id !== message.threadId),
      };
    case "prompt": {
      const added = readPrompts([message.prompt]).filter(
        ({ request }) =>
          !state.prompts.some((p) => p.request.id === request.id),
      );
      return { ...state, prompts: [...state.prompts, ...added] };
    }
    case "prompt_resolved":
      return {
        ...state,
        prompts: state.prompts.filter(
          (p) => p.request.id !== message.requestId,
        ),
      };
    default:
      return state;
  }
}
