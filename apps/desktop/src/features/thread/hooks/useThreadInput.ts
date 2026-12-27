import { useEffect, useRef, useState } from "react";
import {
  beforeTyped,
  draftKeyForThread,
  loadDraft,
  newThreadDraftKey,
  saveDraft,
} from "../../../lib/threadDraft";

// How long typing has to pause before the draft is written to localStorage:
// a synchronous write per keystroke shows up as input lag in a long thread.
const DRAFT_SAVE_MS = 300;

interface PendingDraft {
  key: string;
  value: string;
}

// Whether the box moving from draft key `from` to `to` with `input` in it
// is a new thread's first message going out: the thread became a
// thread (its key moved off the new-thread draft) in the same update
// that emptied the box. The new-thread draft is then that message, to drop
// rather than keep, or the next new thread would start with it.
export function sentNewThread(from: string, to: string, input: string) {
  return from === newThreadDraftKey && to !== from && !input;
}

// The message box's text: seeded from and persisted to this thread's
// localStorage draft (debounced, and written at once when the thread
// changes, the box unmounts or the window closes), plus the textarea ref
// that programmatic edits need.
export function useThreadInput(threadId: string | null) {
  const threadDraftKey = draftKeyForThread(threadId);
  const [input, setInput] = useState(() => loadDraft(threadDraftKey));
  const pending = useRef<PendingDraft | null>(null);
  // The draft key the box last belonged to.
  const lastKey = useRef(threadDraftKey);
  useEffect(() => {
    const flush = () => {
      if (pending.current)
        saveDraft(pending.current.key, pending.current.value);
      pending.current = null;
    };
    const fromKey = lastKey.current;
    lastKey.current = threadDraftKey;
    if (sentNewThread(fromKey, threadDraftKey, input)) {
      // Its draft, saved or still waiting, goes.
      if (pending.current?.key === newThreadDraftKey) pending.current = null;
      saveDraft(newThreadDraftKey, "");
    } else if (
      threadDraftKey === newThreadDraftKey &&
      fromKey !== threadDraftKey
    ) {
      // A new thread again: the thread couldn't be made, and has no draft.
      pending.current = null;
    } else if (pending.current && pending.current.key !== threadDraftKey) {
      // Another thread's draft still waiting: write it first.
      flush();
    }
    pending.current = { key: threadDraftKey, value: input };
    const timer = window.setTimeout(flush, DRAFT_SAVE_MS);
    return () => window.clearTimeout(timer);
  }, [threadDraftKey, input]);
  useEffect(() => {
    const flush = () => {
      if (pending.current)
        saveDraft(pending.current.key, pending.current.value);
      pending.current = null;
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // The textarea is controlled by `input` (Astryx `TextArea` in
  // `ComposerInput`); typing round-trips the same value, which React doesn't
  // write back, so native undo/redo (Ctrl+Z) survives. Programmatic changes
  // (clearing on send, inserting a slash-command template) also write the DOM
  // node directly, so code reading it in the same tick sees the new text.
  function setInputValue(value: string) {
    setInput(value);
    if (textareaRef.current) textareaRef.current.value = value;
  }

  // Puts `text` before what was typed.
  function prependInput(text: string) {
    const box = textareaRef.current;
    if (box) setInputValue(beforeTyped(text, box.value));
    // An agent's question is in its place.
    else setInput((typed) => beforeTyped(text, typed));
  }

  return { input, setInput, setInputValue, prependInput, textareaRef };
}
