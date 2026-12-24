import type {
  DoneThreads,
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
  /** Null for one that doesn't say. */
  done: DoneThreads | null;
  /** Oldest first. */
  prompts: RemotePrompt[];
  /** What this phone may do there, as last heard: another request is answered
   * `not_allowed`. */
  access: RemoteAccess;
}

export const EMPTY_REMOTE_STATE: RemoteState = {
  projects: [],
  threads: [],
  done: null,
  prompts: [],
  access: { level: "read" },
};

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
    case "welcome":
    case "access":
      return { ...state, access: readAccess(message.access) };
    case "snapshot":
      return readRemoteState({
        ...state,
        projects: message.projects,
        threads: message.threads,
        done: message.done ?? null,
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
    case "done_threads":
      return { ...state, done: message.done };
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
