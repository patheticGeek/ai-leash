import { createInOrder } from "@ai-leash/core/host";
import type { PanelId } from "@ai-leash/ui/settings";
import { useEffect } from "react";
import { host } from "../../lib/host";
import { useTauriEvent } from "../../lib/useTauriEvent";
import { useAppStore } from "../../store";
import { useIsBoardView } from "../board/useIsBoardView";
import { showThread } from "../thread/showThread";
import { visibleThreadsKey } from "./visibleThreads";

const inOrder = createInOrder();

// Desktop notifications (`notifications.rs`): tells the host which threads
// are on screen, so it doesn't notify about them, and opens the thread or the
// Settings panel a clicked notification names.
export function useNotifications() {
  const isBoard = useIsBoardView();
  const key = useAppStore((s) => visibleThreadsKey(s, isBoard));
  useEffect(() => {
    const threadIds = key ? key.split("\n") : [];
    inOrder(() =>
      host.request("window.set_visible_threads", { threadIds }),
    ).catch(console.error);
  }, [key]);
  useTauriEvent<{ threadId: string } | { settingsPanel: PanelId }>(
    "notification://open",
    (target) => {
      if ("threadId" in target) void showThread(target.threadId);
      else useAppStore.getState().openSettings(target.settingsPanel);
    },
  );
}
