import type { DraftContent } from "@ai-leash/core/host";
import type { DraftOf } from "@ai-leash/core/types";
import { useRef } from "react";
import { drafts, useDraft } from "@/data/drafts";
import { useAppStore } from "@/store";

/** What's in a thread's message box: its text and files, and the textarea ref
 * that programmatic edits need. `threadId`: null for the new thread of the open
 * project, whose draft stays with the project. */
export function useThreadDraft(threadId: string | null) {
  const projectId = useAppStore((s) => s.projectId) ?? undefined;
  const of: DraftOf = threadId === null ? { projectId } : { threadId };
  const { text: input, attachments } = useDraft(of);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const setInput = (text: string) =>
    drafts.change(of, (draft) =>
      draft.text === text ? draft : { ...draft, text },
    );

  // The textarea is controlled by `input` (Astryx `TextArea` in
  // `ComposerInput`); typing round-trips the same value, which React doesn't
  // write back, so native undo/redo (Ctrl+Z) survives. Programmatic changes
  // (clearing on send, inserting a slash-command template) also write the DOM
  // node directly, so code reading it in the same tick sees the new text.
  function setInputValue(value: string) {
    setInput(value);
    if (textareaRef.current) textareaRef.current.value = value;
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
    textareaRef,
    attachments,
    setAttachments,
  };
}
