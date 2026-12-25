// What's written in a message box and isn't sent yet, shared by the computer's
// window and every phone: what the `drafts.…` methods (`rpc.ts`) take and give,
// and what `drafts:…` tells. `crates/protocol/src/drafts.rs` mirrors it, under
// the same rules as `messages.ts`.
//
// All of it takes Read & write, as a message box does. Whoever writes shows it
// at once and says it here a little later; the last one written wins.

import type { DraftOf, SavedDraft } from "../host/index.ts";
import { readAttachments } from "./readTranscript.ts";
import type { RemoteAttachment } from "./transcript.ts";

/** Whose message box: a thread's, or that of a project's next thread. Neither:
 * of the next thread without a project. */
export interface RemoteDraftPlace {
  threadId?: string;
  projectId?: string;
}

export interface RemoteDraft {
  text: string;
  attachments?: RemoteAttachment[];
  /** Epoch milliseconds. */
  updatedAt: number;
}

export interface DraftsMethods {
  /** None: nothing was written there yet. One that was sent or emptied is there
   * too, with nothing in it. */
  "drafts.get": {
    params: RemoteDraftPlace;
    result: { draft?: RemoteDraft };
  };
  /** `updatedAt`: when it was written, and later than any the phone knows of it.
   * Later than the computer's clock counts as now. The answer is the draft that's
   * there then: another one, if that was written later. */
  "drafts.set": {
    params: RemoteDraftPlace & {
      text: string;
      /** Ids of files that were sent up. */
      attachments?: string[];
      updatedAt: number;
    };
    result: { draft: RemoteDraft };
  };
}

export type DraftsTopic =
  | `drafts:thread:${string}`
  | `drafts:project:${string}`
  | "drafts:no_project";

/** By anyone: whoever knows a draft of that time wrote it. */
export type DraftsTopicEvent = { type: "changed"; updatedAt: number };

/** Null for one of a newer desktop's. */
export function readDraftsEvent(
  event: DraftsTopicEvent,
): DraftsTopicEvent | null {
  return event.type === "changed" ? event : null;
}

// ---- As the app has it ------------------------------------------------------

export const draftPlace = (of: DraftOf): RemoteDraftPlace =>
  "threadId" in of
    ? { threadId: of.threadId }
    : of.projectId === null
      ? {}
      : { projectId: of.projectId };

export const draftsTopic = (of: DraftOf): DraftsTopic =>
  "threadId" in of
    ? `drafts:thread:${of.threadId}`
    : of.projectId === null
      ? "drafts:no_project"
      : `drafts:project:${of.projectId}`;

export const readDraft = ({
  text,
  attachments,
  updatedAt,
}: RemoteDraft): SavedDraft => ({
  text,
  attachments: readAttachments(attachments),
  updatedAt,
});
