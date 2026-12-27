import { useThreadStreamField } from "@ai-leash/client/threads";
import type { ThreadSurface } from "@ai-leash/ui/thread";
import { useMemo, useSyncExternalStore } from "react";
import { useSubAgents } from "@/data/subAgents";
import { getBrowserPage, subscribeBrowserPages } from "@/lib/browserPages";
import { api } from "@/lib/tauriApi";
import { useActiveCheckout } from "@/lib/useActiveCheckout";
import { useAppStore } from "@/store";
import { agentBrowserTabId } from "@/store/panelSlice";
import { threadStreams } from "../../../data/threadStreams";
import { showThread } from "../showThread";
import ResolveThread from "./ResolveThread";

const onOpenThread = (id: string) => void showThread(id);

const onOpenAttachment = (id: string, isReveal: boolean) =>
  void api.openAttachment(id, isReveal).catch(() => {});

// Who has the page of a thread's agent; undefined when there's no page.
function useBrowserHolder(threadId: string | undefined) {
  const tabId = threadId && agentBrowserTabId(threadId);
  return useSyncExternalStore(subscribeBrowserPages, () =>
    tabId ? getBrowserPage(tabId).state?.agent?.control : undefined,
  );
}

// What a transcript's rows reach in the desktop app (`ThreadSurface`): the
// threads and sub-agents they name, and the tabs that opening one, a mention,
// a preview or the plan goes to. All of it is the thread on screen's, for a
// side thread's or a sub-agent's transcript too, since their tabs open in it;
// but for the browser, which is that of the transcript's own agent (`ownId`).
// Kept stable between changes, so a streamed chunk doesn't re-render every
// row that reads it.
export function useThreadSurface(ownId: string | undefined): ThreadSurface {
  const browserHolder = useBrowserHolder(ownId);
  const openAgentBrowser = useAppStore((s) => s.openAgentBrowser);
  const threadId = useAppStore((s) => s.activeThreadId);
  const openThreadTab = useAppStore((s) => s.openThreadTab);
  const openPreviewTab = useAppStore((s) => s.openPreviewTab);
  const openPlanTab = useAppStore((s) => s.openPlanTab);
  const subAgents = useSubAgents(threadId);
  const checkoutPath = useActiveCheckout()?.path ?? null;
  const currentPlanText =
    useThreadStreamField(threadStreams, threadId, "plans")?.proposal?.text ??
    null;
  return useMemo(
    () => ({
      ResolveThread,
      onOpenThread,
      subAgents: subAgents.map(({ subThreadId, description, status }) => ({
        id: subThreadId,
        description,
        status,
      })),
      onOpenSubAgent: openThreadTab,
      checkoutPath,
      onPreviewFile: (path) => openPreviewTab({ path }),
      currentPlanText,
      onOpenPlan: threadId ? () => openPlanTab(threadId) : undefined,
      onOpenAttachment,
      browser:
        ownId && browserHolder
          ? {
              onShow: () => openAgentBrowser(ownId),
              isTaken: browserHolder === "user",
            }
          : undefined,
    }),
    [
      ownId,
      browserHolder,
      openAgentBrowser,
      threadId,
      subAgents,
      checkoutPath,
      currentPlanText,
      openThreadTab,
      openPreviewTab,
      openPlanTab,
    ],
  );
}
