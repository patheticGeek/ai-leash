import { useEffect, useRef, useState } from "react";
import { chatDraftKeyForSession } from "../../../lib/chatDraft";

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

// The message box's text: seeded from and persisted to this conversation's
// localStorage draft (debounced, and written at once when the conversation
// changes, the box unmounts or the window closes), plus the textarea ref
// that programmatic edits need.
export function useChatInput(sessionId: string | null) {
  const chatDraftKey = chatDraftKeyForSession(sessionId);
  const [input, setInput] = useState(() => loadChatDraft(chatDraftKey));
  const pending = useRef<PendingDraft | null>(null);
  useEffect(() => {
    const flush = () => {
      if (pending.current) saveChatDraft(pending.current);
      pending.current = null;
    };
    // Another conversation's draft still waiting: write it before this one's.
    if (pending.current && pending.current.key !== chatDraftKey) flush();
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
