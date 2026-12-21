import { ChatComposerDrawer } from "@astryxdesign/core/Chat";
import { Token } from "@astryxdesign/core/Token";
import { Ban, MessageSquare } from "lucide-react";
import type { ChatDropState } from "@/lib/chatDrop";

// The composer's drop target while a chat (a sidebar row, chat tab or task
// card) is dragged over it, like the attachments drawer's "Drop to attach":
// dropping writes `@chat:<handle> ` in at the caret. Over the dragged chat's
// own composer it says the drop does nothing instead.
export default function ChatDropDrawer({
  state,
}: {
  state: Exclude<ChatDropState, null>;
}) {
  return (
    <ChatComposerDrawer label="Chat reference" aria-label="Chat reference">
      {state === "self" ? (
        <Token label="A chat can't reference itself" icon={<Ban size={14} />} />
      ) : (
        <Token
          label="Drop to reference this chat"
          icon={<MessageSquare size={14} />}
        />
      )}
    </ChatComposerDrawer>
  );
}
