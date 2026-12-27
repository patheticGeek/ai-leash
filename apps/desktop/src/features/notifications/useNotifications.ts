import type { PanelId } from "@ai-leash/ui/settings";
import { useEffect } from "react";
import { api } from "../../lib/tauriApi";
import { useTauriEvent } from "../../lib/useTauriEvent";
import { useAppStore } from "../../store";
import { useIsBoardView } from "../board/useIsBoardView";
import { showThread } from "../thread/showThread";
import { visibleThreadsKey } from "./visibleThreads";

// Desktop notifications (`notifications.rs`): tells the backend which threads
// are on screen, so it doesn't notify about them, and opens the thread or the
// Settings panel a clicked notification names.
export function useNotifications() {
  const isBoard = useIsBoardView();
  const key = useAppStore((s) => visibleThreadsKey(s, isBoard));
  useEffect(() => {
    void api.setVisibleThreads(key ? key.split("\n") : []);
  }, [key]);
  useTauriEvent<{ threadId: string } | { settingsPanel: PanelId }>(
    "notification://open",
    (target) => {
      if ("threadId" in target) void showThread(target.threadId);
      else useAppStore.getState().openSettings(target.settingsPanel);
    },
  );
}
