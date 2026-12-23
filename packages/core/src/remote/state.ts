import type {
  HostMessage,
  RemoteProject,
  RemotePrompt,
  RemoteThread,
} from "./messages.ts";

/** What the desktop last said, as the phone holds it. */
export interface RemoteState {
  /** In the order they were added. */
  projects: RemoteProject[];
  threads: RemoteThread[];
  /** Oldest first. */
  prompts: RemotePrompt[];
}

export const EMPTY_REMOTE_STATE: RemoteState = {
  projects: [],
  threads: [],
  prompts: [],
};

/** The thread a prompt shows under: a sub-agent's is its owner's. */
export function promptThreadId({ kind, request }: RemotePrompt): string {
  return kind === "permission"
    ? (request.ownerThreadId ?? request.threadId)
    : request.threadId;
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
 * so there Kotlin does this (`Link.kt` in `apps/mobile`): change both.
 */
export function applyHostMessage(
  state: RemoteState,
  message: HostMessage,
): RemoteState {
  switch (message.type) {
    case "snapshot":
      return {
        // Older ones don't send them.
        projects: message.projects ?? [],
        threads: message.threads,
        prompts: message.prompts,
      };
    case "projects":
      return { ...state, projects: message.projects };
    case "thread": {
      const { thread } = message;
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
      const { id } = message.prompt.request;
      if (state.prompts.some((p) => p.request.id === id)) return state;
      return { ...state, prompts: [...state.prompts, message.prompt] };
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
