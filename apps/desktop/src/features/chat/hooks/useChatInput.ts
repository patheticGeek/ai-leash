import { useEffect, useRef, useState } from "react";
import {
  chatDraftKeyForSession,
  newThreadDraftKey,
} from "../../../lib/chatDraft";

function loadChatDraft(key: string | null): string {
  try {
    return key ? (localStorage.getItem(key) ?? "") : "";
  } catch {
    return "";
  }
}

// How long typing has to pause before the draft is written to localStorage:
// a synchronous write per keystroke shows up as input lag in a long chat.
const DRAFT_SAVE_MS = 300;

interface PendingDraft {
  key: string;
  value: string;
}

function saveChatDraft({ key, value }: PendingDraft) {
  try {
    if (value) {
      localStorage.setItem(key, value);
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // Draft persistence is best-effort when storage is unavailable.
  }
}

// Whether the box moving from draft key `from` to `to` with `input` in it
// is a new thread's first message going out: the thread became a
// conversation (its key moved off the new-thread draft) in the same update
// that emptied the box. The new-thread draft is then that message, to drop
// rather than keep, or the next new thread would start with it.
export function sentNewThread(from: string, to: string, input: string) {
  return from === newThreadDraftKey && to !== from && !input;
}

// The message box's text: seeded from and persisted to this conversation's
// localStorage draft (debounced, and written at once when the conversation
// changes, the box unmounts or the window closes), plus the textarea ref
// that programmatic edits need.
export function useChatInput(sessionId: string | null) {
  const chatDraftKey = chatDraftKeyForSession(sessionId);
  const [input, setInput] = useState(() => loadChatDraft(chatDraftKey));
  const pending = useRef<PendingDraft | null>(null);
  // The draft key the box last belonged to.
  const lastKey = useRef(chatDraftKey);
  useEffect(() => {
    const flush = () => {
      if (pending.current) saveChatDraft(pending.current);
      pending.current = null;
    };
    const fromKey = lastKey.current;
    lastKey.current = chatDraftKey;
    if (sentNewThread(fromKey, chatDraftKey, input)) {
      // Its draft, saved or still waiting, goes.
      if (pending.current?.key === newThreadDraftKey) pending.current = null;
      saveChatDraft({ key: newThreadDraftKey, value: "" });
    } else if (pending.current && pending.current.key !== chatDraftKey) {
      // Another conversation's draft still waiting: write it first.
      flush();
    }
    pending.current = { key: chatDraftKey, value: input };
    const timer = window.setTimeout(flush, DRAFT_SAVE_MS);
    return () => window.clearTimeout(timer);
  }, [chatDraftKey, input]);
  useEffect(() => {
    const flush = () => {
      if (pending.current) saveChatDraft(pending.current);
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

  return { input, setInput, setInputValue, textareaRef };
}
