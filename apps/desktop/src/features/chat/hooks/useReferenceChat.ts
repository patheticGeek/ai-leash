import { useToast } from "@astryxdesign/core/Toast";
import { useCallback } from "react";
import { requestChatMention } from "@/lib/chatDrop";

// "Reference in chat" (a sidebar row's, a chat tab's or a task card's menu):
// writes `@chat:<handle> ` into the message box used last that isn't the
// chat's own (`requestChatMention`), the keyboard and menu path beside
// dragging the chat onto a composer. Says so when there's no other chat open
// to put it in.
export function useReferenceChat(): (conversationId: string) => void {
  const showToast = useToast();
  return useCallback(
    (conversationId: string) => {
      if (!requestChatMention(conversationId)) {
        showToast({ body: "Open another chat to reference this one in" });
      }
    },
    [showToast],
  );
}
