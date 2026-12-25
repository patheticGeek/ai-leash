import type { Attachment, BackendConfig } from "@ai-leash/core/types";
import { isUsable } from "@ai-leash/core/workspace";
import {
  BACKEND_CAPABILITIES,
  type BackendCapabilities,
  type BackendKind,
} from "../../data/backends";
import { host } from "../../lib/hostApi";
import { api } from "../../lib/tauriApi";

// Whoever answers this thread, as one object: what it can do (`caps`)
// and how to talk to it. Built by `useThread`; the thread panel, composer
// and transcript call these instead of branching on Ollama vs
// OpenAI-compatible vs ACP — the frontend counterpart of Rust's `Backend`
// trait. Every call names the backend by id and Rust resolves it, so the
// kinds only differ in `caps`.
export interface ThreadBackend {
  id: string;
  kind: BackendKind;
  caps: BackendCapabilities;
  // Everything needed to send is picked (a model, unless the backend runs
  // its own loop, and one still offered) and the backend exists and is
  // switched on.
  ready: boolean;
  send(
    threadId: string,
    message: string,
    attachments: Attachment[],
  ): Promise<void>;
  // Puts a message in the thread's queue, to go with this backend's
  // current picks when a turn ends (`thread/queue.rs`).
  queue(
    threadId: string,
    message: string,
    attachments: Attachment[],
  ): Promise<void>;
  // Only when `caps.retry`.
  retry(threadId: string): Promise<void>;
  // Only when `caps.compaction`; resolves to the summary.
  compact(threadId: string): Promise<string>;
  // Only when `caps.warmup`.
  warm(threadId: string): Promise<void>;
}

function unsupported(what: string): () => Promise<never> {
  return () => Promise.reject(new Error(`This agent doesn't support ${what}`));
}

// `config` is undefined when the thread's backend was deleted in
// Settings; the result is then never `ready`. Nor is it when `modelOffered`
// is false: the picked model has dropped out of the backend's model list.
export function createThreadBackend(
  config: BackendConfig | undefined,
  model: string,
  effort: string | null,
  agentMode: string | null,
  modelOffered = true,
): ThreadBackend {
  const kind = config?.kind ?? "ollama";
  const caps = BACKEND_CAPABILITIES[kind];
  const id = config?.id ?? "";
  const agent = { backendId: id, model, effort, agentMode };
  return {
    id,
    kind,
    caps,
    ready:
      !!config &&
      isUsable(config) &&
      modelOffered &&
      (caps.ownsAgentLoop || !!model),
    send: (threadId, text, attached) =>
      host.compose.send({
        threadId,
        text,
        attachments: attached.map((a) => a.id),
        agent,
      }),
    queue: (threadId, text, attached) =>
      host.compose.queue({
        threadId,
        text,
        attachments: attached.map((a) => a.id),
        agent,
      }),
    retry: caps.retry
      ? (threadId) => host.compose.retry(threadId, agent)
      : unsupported("retry"),
    compact: caps.compaction
      ? async (threadId) => (await host.compose.compact(threadId, agent)) ?? ""
      : unsupported("/compact"),
    warm: caps.warmup
      ? (threadId) => api.warmThread(threadId, id)
      : unsupported("warm-up"),
  };
}
