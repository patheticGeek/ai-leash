// Writing in a thread from the phone: what the `compose.…` methods (`rpc.ts`)
// take and give, and what `compose:<thread id>` tells.
// `crates/protocol/src/compose.rs` mirrors it, under the same rules as
// `messages.ts`.

import type { RemoteAttachment } from "./transcript.ts";

interface OfThread {
  threadId: string;
}

/** It's done, or has started: what came of it comes as events. */
type Done = Record<string, never>;

export interface ComposeMethods {
  /** With what's picked for the thread. While a turn runs it's queued behind
   * it instead, so the phone needn't know which. */
  "compose.send": {
    /** `@path` and `@thread:<start of an id>` in `text` are mentions.
     * `attachments`: ids of finished uploads. */
    params: OfThread & { text: string; attachments?: string[] };
    result: Done;
  };
  /** Ends the turn that runs. What's queued stays. */
  "compose.stop": { params: OfThread; result: Done };
  /** The last message once more, where `canRetry`. */
  "compose.retry": { params: OfThread; result: Done };
  /** In the thread's folder; its output becomes part of the thread. */
  "compose.run_command": {
    params: OfThread & { command: string };
    result: Done;
  };
  "compose.clear": { params: OfThread; result: Done };
  /** Where `canCompact`. */
  "compose.compact": { params: OfThread; result: Done };
  /** What waits for the turn to end, next to go first. */
  "compose.queue": {
    params: OfThread;
    result: { messages: RemoteQueuedMessage[] };
  };
  /** `not_found` for one that was sent or removed meanwhile, as the next
   * ones. */
  "compose.queue_edit": {
    params: OfThread & { messageId: number; text: string };
    result: Done;
  };
  "compose.queue_remove": {
    params: OfThread & { messageId: number };
    result: Done;
  };
  /** `index`: its new place, 0 for the next to go. */
  "compose.queue_move": {
    params: OfThread & { messageId: number; index: number };
    result: Done;
  };
  /** Ends a turn that runs, for it. */
  "compose.queue_send_now": {
    params: OfThread & { messageId: number };
    result: Done;
  };
  /** Who answers the thread, and what can be picked for it. */
  "compose.options": {
    /** `isWriting`: the user began a message, so an agent that isn't running
     * is started, and then has more to say (`commands`). */
    params: OfThread & { isWriting?: boolean };
    result: ComposeOptions;
  };
  /** Apart from the options, since an agent may have to be asked. In the order
   * of the computer's settings. */
  "compose.models": { params: OfThread; result: { agents: AgentModels[] } };
  /** Changes what's there, and leaves the rest. It counts from the next message
   * on, and for a connected agent at once. */
  "compose.pick": {
    params: OfThread & ComposePick;
    result: ComposeOptions;
  };
  /** Files and folders of the thread's checkout whose path is like `query`, the
   * best match first. */
  "compose.files": {
    params: OfThread & { query: string };
    /** `path`: from the checkout on, with `/` in it on every system. */
    result: { files: { path: string; isDir?: boolean }[] };
  };
  /** All that can be mentioned in the thread: its project's and its own side
   * threads. Not all of them are in the phone's list. */
  "compose.threads": {
    params: OfThread;
    result: { threads: MentionedThread[] };
  };
  /** A file on the phone goes to the computer in pieces, one after the other,
   * since a message only holds so much (`MAX_MESSAGE_BYTES`). It's gone when
   * the connection is, unless it's finished. `size` is in bytes. */
  "compose.upload_start": {
    params: { name: string; size: number };
    result: { uploadId: string };
  };
  /** `offset`: how many bytes came before it. `data`: in base64, with its
   * padding. */
  "compose.upload_piece": {
    params: { uploadId: string; offset: number; data: string };
    result: Done;
  };
  /** It lies on the computer from then on, for `compose.send`. */
  "compose.upload_finish": {
    params: { uploadId: string };
    result: { attachment: RemoteAttachment };
  };
  /** An upload that's called off, or an attachment that won't be sent, by its
   * id. */
  "compose.upload_discard": { params: { id: string }; result: Done };
  /** Its agent starts a session anew, after it couldn't take up the old one
   * (`session_lost`). */
  "compose.new_session": { params: { threadId: string }; result: Done };
  /** Whether the model picked for it can see images. Left out: its provider
   * doesn't say, or the agent says it itself (`refusesImages`). */
  "compose.sees_images": {
    params: { threadId: string };
    result: { seesImages?: boolean };
  };
}

export interface RemoteQueuedMessage {
  id: number;
  text: string;
  attachments?: RemoteAttachment[];
  /** Why it couldn't be sent, if that was tried. */
  error?: string;
  /** `text` is only its beginning, the rest was too long to send: it can't be
   * edited from this. */
  isCut?: boolean;
}

export interface ComposeOptions {
  agent: ComposeAgent;
  /** Why nothing can be sent as it is, for the user. */
  blocked?: string;
  /** Empty: the agent's own default. */
  model: string;
  /** What the agent calls it. */
  modelName?: string;
  /** None: the agent has none, or hasn't said yet. */
  effort?: Choices;
  /** The agent's own modes, which go in the place of `permission`. */
  mode?: Choices;
  permission?: PermissionChoice;
  /** What `/` offers, besides the app's own. */
  commands?: { name: string; description?: string; hint?: string }[];
  canRetry?: boolean;
  canCompact?: boolean;
  /** The agent said it doesn't take images. */
  refusesImages?: boolean;
  /** A program of its own, which reads its own instructions. */
  isExternal?: boolean;
}

export interface ComposeAgent {
  id: string;
  name: string;
}

/** One of `options` is picked; without `value`, whatever the agent starts
 * with. */
export interface Choices {
  value?: string;
  options: Choice[];
}

export interface Choice {
  value: string;
  name: string;
  description?: string;
}

const PERMISSIONS = [
  /** Asks before all that needs approval. */
  "ask_first",
  /** Edits the project's files without asking. */
  "auto_review",
  /** Never asks. */
  "full_access",
] as const;

export type PermissionChoice = (typeof PERMISSIONS)[number];

export interface AgentModels extends ComposeAgent {
  /** None that are known: the agent itself can still be picked. */
  models: Choice[];
  /** It takes a model by any name, and doesn't list them. */
  takesAnyModel?: boolean;
}

export interface ComposePick {
  /** An agent's id. Another one than now starts with its own defaults. */
  agent?: string;
  model?: string;
  effort?: string;
  mode?: string;
  permission?: PermissionChoice;
}

export interface MentionedThread {
  id: string;
  title?: string;
  taskNumber?: number;
  /** The project's own thread. */
  isBoard?: boolean;
  isSide?: boolean;
}

export type ComposeTopicEvent =
  /** All that's queued now. */
  | { type: "queue"; messages: RemoteQueuedMessage[] }
  /** `compose.options` may say something else now. */
  | { type: "options_changed" };

/** A permission level this app doesn't know is left out: the app can't say what
 * it allows. */
export function readComposeOptions(options: ComposeOptions): ComposeOptions {
  const { permission, ...rest } = options;
  return {
    ...rest,
    model: rest.model ?? "",
    ...(permission && PERMISSIONS.includes(permission) ? { permission } : {}),
  };
}

/** Null for one of a newer desktop's. */
export function readComposeEvent(
  event: ComposeTopicEvent,
): ComposeTopicEvent | null {
  return event.type === "queue" || event.type === "options_changed"
    ? event
    : null;
}
