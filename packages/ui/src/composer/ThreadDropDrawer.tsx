import { ChatComposerDrawer } from "@astryxdesign/core/Chat";
import { Token } from "@astryxdesign/core/Token";
import { Ban, MessageSquare } from "lucide-react";

// What dropping the dragged thread here does: "mention" writes it in,
// "self" (it's this thread) nothing.
export type ThreadDrop = "mention" | "self";

// The composer's drop target while a thread (a nav panel row, a tab or a task
// card) is dragged over it, like the attachments drawer's "Drop to attach":
// dropping writes `@thread:<handle> ` in at the caret. Over the dragged
// thread's own composer it says the drop does nothing instead.
export default function ThreadDropDrawer({ state }: { state: ThreadDrop }) {
  return (
    <ChatComposerDrawer label="Thread mention" aria-label="Thread mention">
      {state === "self" ? (
        <Token label="A thread can't mention itself" icon={<Ban size={14} />} />
      ) : (
        <Token
          label="Drop to mention this thread"
          icon={<MessageSquare size={14} />}
        />
      )}
    </ChatComposerDrawer>
  );
}
