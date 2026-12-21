import { type RefObject, useEffect, useRef, useState } from "react";
import { type ChatDropState, registerChatDropTarget } from "@/lib/chatDrop";

// Makes a composer's dock a drop target for chats (`lib/chatDrop.ts`): a
// sidebar row, chat tab or task card dropped on it is written in as
// `@chat:<handle> ` (`insert`), and "Reference in chat" lands here when this
// is the composer used last. Returns what to show while a chat is dragged
// over it.
export function useChatDropTarget(
  sessionId: string | null,
  dockRef: RefObject<HTMLElement | null>,
  insert: (conversationId: string) => void,
): ChatDropState {
  const [state, setState] = useState<ChatDropState>(null);
  const insertRef = useRef(insert);
  useEffect(() => {
    insertRef.current = insert;
  });
  useEffect(
    () =>
      registerChatDropTarget({
        element: () => dockRef.current,
        sessionId,
        insert: (id) => insertRef.current(id),
        setState,
      }),
    [sessionId, dockRef],
  );
  return state;
}
