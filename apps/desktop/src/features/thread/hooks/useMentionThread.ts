import { useToast } from "@ai-leash/ui/primitives";
import { useCallback } from "react";
import { type DropMention, requestMention } from "@/lib/threadDrop";

// "Mention in thread" (a nav panel row's, a tab's or a task card's menu):
// writes the mention's token into the message box used last (`requestMention`),
// the keyboard and menu path beside dragging it onto a composer. A thread skips
// its own box. Says so when there's none to put it in.
export function useMention(): (mention: DropMention) => void {
  const showToast = useToast();
  return useCallback(
    (mention: DropMention) => {
      if (requestMention(mention)) return;
      showToast({
        body:
          mention.kind === "thread"
            ? "Open another thread to mention this one in"
            : "Open a thread to mention this in",
      });
    },
    [showToast],
  );
}

export function useMentionThread(): (threadId: string) => void {
  const mention = useMention();
  return useCallback(
    (threadId: string) => mention({ kind: "thread", threadId }),
    [mention],
  );
}
