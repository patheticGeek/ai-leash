import { useEffect, useRef, useState } from "react";
import { chatDraftKeyForSession } from "../../../lib/chatDraft";

function loadChatDraft(key: string | null): string {
  try {
    return key ? (localStorage.getItem(key) ?? "") : "";
  } catch {
    return "";
  }
}

// The message box's text: seeded from and persisted to this conversation's
// localStorage draft, plus the textarea ref that programmatic edits need.
export function useChatInput(sessionId: string | null) {
  const chatDraftKey = chatDraftKeyForSession(sessionId);
  const [input, setInput] = useState(() => loadChatDraft(chatDraftKey));
  useEffect(() => {
    try {
      if (input) {
        localStorage.setItem(chatDraftKey, input);
      } else {
        localStorage.removeItem(chatDraftKey);
      }
    } catch {
      // Draft persistence is best-effort when storage is unavailable.
    }
  }, [chatDraftKey, input]);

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
