import {
  BACKEND_CAPABILITIES,
  type BackendCapabilities,
  type BackendKind,
  isUsable,
} from "../../data/backends";
import { type Attachment, api, type BackendConfig } from "../../lib/tauriApi";

// Whoever answers this conversation, as one object: what it can do (`caps`)
// and how to talk to it. Built by `useChatSession`; the chat panel, composer
// and transcript call these instead of branching on Ollama vs
// OpenAI-compatible vs ACP — the frontend counterpart of Rust's `Backend`
// trait. Every call names the backend by id and Rust resolves it, so the
// kinds only differ in `caps`.
export interface ChatBackend {
  id: string;
  kind: BackendKind;
  caps: BackendCapabilities;
  // Everything needed to send is picked (a model, unless the backend runs
  // its own loop, and one still offered) and the backend exists and is
  // switched on.
  ready: boolean;
  // `takeOver`: see `api.sendPrompt`.
  send(
    sessionId: string,
    message: string,
    attachments: Attachment[],
    takeOver: boolean,
  ): Promise<void>;
  // Puts a message in the conversation's queue, to go with this backend's
  // current picks when a turn ends (`chat/queue.rs`).
  queue(
    sessionId: string,
    message: string,
    attachments: Attachment[],
  ): Promise<void>;
  // Only when `caps.retry`.
  retry(sessionId: string): Promise<void>;
  // Only when `caps.compaction`; resolves to the summary.
  compact(sessionId: string): Promise<string>;
  // Only when `caps.warmup`.
  warm(sessionId: string): Promise<void>;
}

function unsupported(what: string): () => Promise<never> {
  return () => Promise.reject(new Error(`This agent doesn't support ${what}`));
}

// `config` is undefined when the conversation's backend was deleted in
// Settings; the result is then never `ready`. Nor is it when `modelOffered`
// is false: the picked model has dropped out of the backend's model list.
export function createChatBackend(
  config: BackendConfig | undefined,
  model: string,
  effort: string | null,
  agentMode: string | null,
  modelOffered = true,
): ChatBackend {
  const kind = config?.kind ?? "ollama";
  const caps = BACKEND_CAPABILITIES[kind];
  const id = config?.id ?? "";
  return {
    id,
    kind,
    caps,
    ready:
      !!config &&
      isUsable(config) &&
      modelOffered &&
      (caps.ownsAgentLoop || !!model),
    send: (sessionId, message, attachments, takeOver) =>
      api.sendPrompt(
        sessionId,
        id,
        model,
        effort,
        agentMode,
        message,
        attachments.map((a) => a.id),
        takeOver,
      ),
    queue: (sessionId, message, attachments) =>
      api.queueMessage(
        sessionId,
        message,
        attachments.map((a) => a.id),
        id,
        model,
        effort,
        agentMode,
      ),
    retry: caps.retry
      ? (sessionId) => api.retryLast(sessionId, id, model, effort)
      : unsupported("retry"),
    compact: caps.compaction
      ? (sessionId) => api.compactConversation(sessionId, id, model)
      : unsupported("/compact"),
    warm: caps.warmup
      ? (sessionId) => api.warmSession(sessionId, id)
      : unsupported("warm-up"),
  };
}
