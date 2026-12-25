// The shapes of threads and what's around them: the queue, permission and
// elicitation requests, sub-agents. What's in a thread is in the host API
// (`generated/host.ts`). Wire shapes of the Rust side's (camelCase) unless
// they say otherwise.

import type { Attachment } from "./generated/host.ts";
import type {
  ElicitationRequest,
  PermissionRequest,
} from "./generated/threadEvents.ts";

// AI Leash's own permission levels, least access first: the same ids as
// our ACP adapters' (Rust's `tools::PermissionLevel`).
export type PermissionLevel = "ask-first" | "auto-review" | "full-access";

// A message waiting in a thread's queue (`db::QueuedMessage`).
export interface QueuedMessage {
  id: number;
  threadId: string;
  text: string;
  attachments: Attachment[];
  backendId: string;
  model: string;
  effort: string | null;
  agentMode: string | null;
  // Why its last send failed; it was put back at the head.
  error: string | null;
}

export interface MentionCandidate {
  path: string;
  isDir: boolean;
}

// Payload of the global `permission://request` event — one listener for the
// whole app (see `NavPanel.tsx`), not per-thread, since `threadId` here is
// what routes it to the right project (see `permissionForThread` in
// `store.ts`).
export type PermissionRequestPayload = PermissionRequest;

// ACP's `_meta`, with what our adapters add to a form under their own key
// (`QUESTION_*_FIELD`, `acp-core/src/extension.ts`). It's the agent's to fill
// in, so read a field only after checking it.
export interface ElicitationMeta {
  "sh.pgd.ai-leash"?: {
    // On an option: text to show while it's the picked one.
    preview?: string;
    // On a property: the question's topic, `title` being the question.
    header?: string;
    // On a string property: the choice this is the "Other" answer to.
    otherFor?: string;
    // On the schema: the request's `message` says nothing of its own.
    isMessageFiller?: boolean;
  };
  [key: string]: unknown;
}

// One selectable value of an enum-like property (`oneOf`/`anyOf` entry).
export interface ElicitationEnumOption {
  const: string;
  title: string;
  description?: string;
  _meta?: ElicitationMeta;
}

// The subset of JSON Schema an ACP `elicitation/create` form may request —
// mirrors `ElicitationPropertySchema` in the protocol schema. Anything whose
// `type` isn't one of these arrives as the last, open-ended variant.
export type ElicitationPropertySchema =
  | {
      type: "string";
      title?: string;
      description?: string;
      _meta?: ElicitationMeta;
      minLength?: number;
      maxLength?: number;
      pattern?: string;
      format?: "email" | "uri" | "date" | "date-time";
      default?: string;
      enum?: string[];
      oneOf?: ElicitationEnumOption[];
    }
  | {
      type: "number" | "integer";
      title?: string;
      description?: string;
      _meta?: ElicitationMeta;
      minimum?: number;
      maximum?: number;
      default?: number;
    }
  | {
      type: "boolean";
      title?: string;
      description?: string;
      _meta?: ElicitationMeta;
      default?: boolean;
    }
  | {
      type: "array";
      title?: string;
      description?: string;
      _meta?: ElicitationMeta;
      minItems?: number;
      maxItems?: number;
      items:
        | { type: "string"; enum: string[] }
        | { anyOf: ElicitationEnumOption[] };
      default?: string[];
    }
  | {
      type: string;
      title?: string;
      description?: string;
      _meta?: ElicitationMeta;
      [key: string]: unknown;
    };

export interface ElicitationSchema {
  type: "object";
  title?: string;
  description?: string;
  properties: Record<string, ElicitationPropertySchema>;
  required?: string[];
  _meta?: ElicitationMeta;
}

// Payload of the global `elicitation://request` event — the agent asking the
// user a structured question mid-turn (ACP `elicitation/create`, form mode).
// Same routing as `PermissionRequestPayload`: one app-wide listener, and
// `threadId` (a sub-agent's: `ownerThreadId`) picks the thread whose composer
// shows it.
// Rust passes the schema through as-is, so it's typed here.
export type ElicitationRequestPayload = Omit<ElicitationRequest, "schema"> & {
  schema: ElicitationSchema;
};

export type ElicitationContentValue = string | number | boolean | string[];

export type ElicitationAnswer =
  | { action: "accept"; content: Record<string, ElicitationContentValue> }
  | { action: "decline" }
  | { action: "cancel" };

// What a fresh thread's system prompt is built from (`context.rs`'s
// `StartingContext`).
export interface StartingContext {
  // "Global AGENTS.md" first if there is one, then the root's "AGENTS.md".
  agentsMd: string[];
  globalMemory: boolean;
  projectMemory: boolean;
  skills: number;
  actions: number;
}

export interface SubAgentSummary {
  id: string;
  ownerThreadId: string;
  description: string;
  status: "running" | "done" | "error";
  startedAt: number; // epoch seconds
  finishedAt: number | null;
  model: string;
  effort: string | null;
  // When the usage limit it stopped on resets (epoch ms), while that limit
  // is pending; null while it runs or once it's over.
  rateLimitResetAt: number | null;
}

// One row of `list_threads` — every top-level thread across
// every known project (excludes sub-agent threads, which have their
// own `SubAgentSummary`/Sub-agents nav panel instead).
export interface ThreadSummary {
  id: string;
  projectId: string | null;
  // `null` for a thread that belongs to no project — it runs in the threads
  // folder (`getThreadsRoot`, the home directory) — see `isProjectless`.
  projectRoot: string | null;
  title: string | null;
  updatedAt: number; // epoch seconds, matches SubAgentSummary.startedAt
  // When the agent last replied (its latest assistant message, epoch
  // seconds), or null before the first reply. `updatedAt` also moves on the
  // user's own messages, so the nav panel's reply age reads this instead.
  lastReplyAt: number | null;
  // Completing a task thread also finishes its associated task.
  done: boolean;
  // Non-null only when this thread runs in a worktree instead of the
  // project's primary checkout — see `BranchBar`. Never a branch name: what
  // that path has checked out can change from outside the app, so the
  // frontend always reads it live (see `watchGitBranch`) instead of trusting
  // a stored value.
  worktreePath: string | null;
  // Persisted backend choice and permission level — see
  // `store/selectionSlice.ts` and `store/permissionSlice.ts`. `backend` is
  // a backend id (`BackendConfig.id`); `model`/`effort`/`agentMode` are
  // meaningless without it.
  backend: string | null;
  model: string | null;
  effort: string | null;
  agentMode: string | null;
  permissionMode: string | null;
  // "project" for a project's board thread (shown as the board, not in the
  // thread list) — see `api.openProjectThread`.
  role: string | null;
  // The board task this thread was started for, if any.
  taskId: string | null;
  taskNumber: number | null;
}

// What runs under one thread (`list_running_under_threads`): its running
// sub-agents and the background terminals it or they started.
export interface RunningUnder {
  subAgents: number;
  commands: number;
}
