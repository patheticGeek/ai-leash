import type { DraftContent } from "@ai-leash/core/host";
import type { DraftOf } from "@ai-leash/core/types";
import type { MessageFieldHandle } from "@ai-leash/ui/composer";
import { useRef } from "react";
import { drafts, useDraft } from "@/data/drafts";
import { useAppStore } from "@/store";

/** What's in a thread's message box: its text and files, and the message
 * field's ref that programmatic edits need. `threadId`: null for the new thread of the open
 * project, whose draft stays with the project. */
export function useThreadDraft(threadId: string | null) {
  const projectId = useAppStore((s) => s.projectId) ?? undefined;
  const of: DraftOf = threadId === null ? { projectId } : { threadId };
  const { text: input, attachments } = useDraft(of);
  const fieldRef = useRef<MessageFieldHandle>(null);

  const setInput = (text: string) =>
    drafts.change(of, (draft) =>
      draft.text === text ? draft : { ...draft, text },
    );

  // The field is controlled by `input`. Programmatic changes (clearing on
  // send, inserting a slash-command template) are also written to it at once,
  // so code reading it in the same tick sees the new text.
  function setInputValue(value: string) {
    setInput(value);
    fieldRef.current?.setValue(value);
  }

  const setAttachments = (
    change: (files: DraftContent["attachments"]) => DraftContent["attachments"],
  ) =>
    drafts.change(of, (draft) => ({
      ...draft,
      attachments: change(draft.attachments),
    }));

  return {
    /** Whose box it is by now. */
    of,
    input,
    setInput,
    setInputValue,
    fieldRef,
    attachments,
    setAttachments,
  };
}
