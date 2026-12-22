import { useToast } from "@astryxdesign/core/Toast";
import { useCallback } from "react";
import { requestThreadMention } from "@/lib/threadDrop";

// "Mention in thread" (a nav panel row's menu) and "Mention in thread" (a thread
// tab's or a task card's):
// writes `@thread:<handle> ` into the message box used last that isn't the
// thread's own (`requestThreadMention`), the keyboard and menu path beside
// dragging the thread onto a composer. Says so when there's no other thread open
// to put it in.
export function useMentionThread(): (threadId: string) => void {
  const showToast = useToast();
  return useCallback(
    (threadId: string) => {
      if (!requestThreadMention(threadId)) {
        showToast({ body: "Open another thread to mention this one in" });
      }
    },
    [showToast],
  );
}
