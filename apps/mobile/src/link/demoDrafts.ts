// What's written in the demo's message boxes: the user's only, and gone with
// the page.

import {
  type DraftsMethods,
  draftsTopic,
  type RemoteDraft,
  type RemoteDraftPlace,
  type RemoteTopic,
  type TopicEvent,
} from "@ai-leash/core/remote";
import type { DemoWriting } from "./demoWriting";
import type { ComputerLink } from "./hostLink";

/** As `ComposeAnswers`. */
export type DraftsAnswers = {
  [M in keyof DraftsMethods]: (
    demo: ComputerLink,
    params: DraftsMethods[M]["params"],
  ) => DraftsMethods[M]["result"] | null;
};

const topicOf = ({ threadId, projectId }: RemoteDraftPlace) =>
  draftsTopic(
    threadId === undefined ? { projectId: projectId ?? null } : { threadId },
  );

export function createDemoDrafts(
  writing: DemoWriting,
  tell: <T extends RemoteTopic>(topic: T, event: TopicEvent<T>) => void,
) {
  const drafts = new Map<string, RemoteDraft>();
  const answers: DraftsAnswers = {
    "drafts.get": (_demo, place) => {
      const draft = drafts.get(topicOf(place));
      return draft ? { draft } : {};
    },
    "drafts.set": (_demo, { text, attachments = [], updatedAt, ...place }) => {
      const topic = topicOf(place);
      const was = drafts.get(topic);
      if (was && was.updatedAt >= updatedAt) return { draft: was };
      const files = writing.attached(attachments);
      const draft = {
        text,
        updatedAt,
        ...(files.length > 0 ? { attachments: files } : {}),
      };
      drafts.set(topic, draft);
      tell(topic, { type: "changed", updatedAt });
      return { draft };
    },
  };
  return { answers, forget: () => drafts.clear() };
}
