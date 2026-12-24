import type {
  HostMessage,
  RemoteProject,
  RemotePrompt,
  RemoteThread,
} from "./messages.ts";
import {
  readCharacter,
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
  /** The desktop's Sanrio character theme (`readCharacter`): left out until
   * it has said, and by desktops from before there were themes. */
  character?: string;
}

export const EMPTY_REMOTE_STATE: RemoteState = {
  projects: [],
  threads: [],
  prompts: [],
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
    case "snapshot":
      return readRemoteState({
        projects: message.projects,
        threads: message.threads,
        prompts: message.prompts,
        // Its own message, after the snapshot.
        character: state.character,
      });
    case "character_theme":
      return { ...state, character: readCharacter(message.character) };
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
