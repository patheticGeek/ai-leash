import { useThreadStreamField } from "@ai-leash/client/threads";
import type { ThreadSurface } from "@ai-leash/ui/thread";
import { useMemo, useSyncExternalStore } from "react";
import { useSubAgents } from "@/data/subAgents";
import {
  agentsTabId,
  getBrowserPage,
  subscribeBrowserPages,
} from "@/lib/browserPages";
import { api } from "@/lib/tauriApi";
import { useActiveCheckout } from "@/lib/useActiveCheckout";
import { useAppStore } from "@/store";
import { threadStreams } from "../../../data/threadStreams";
import { showTab } from "../../tabs/showTab";
import { showThread } from "../showThread";
import ResolveTabMention from "./ResolveTabMention";
import ResolveThread from "./ResolveThread";

const onOpenThread = (id: string) => void showThread(id);

const onOpenAttachment = (id: string, isReveal: boolean) =>
  void api.openAttachment(id, isReveal).catch(() => {});

// The Browser tab a thread's agent uses now, and whether the user has taken it.
function useAgentsTab(threadId: string | undefined) {
  const tabId = useSyncExternalStore(subscribeBrowserPages, () =>
    threadId ? agentsTabId(threadId) : undefined,
  );
  const isTaken = useSyncExternalStore(
    subscribeBrowserPages,
    () =>
      tabId !== undefined &&
      getBrowserPage(tabId).state?.agent?.control === "user",
  );
  return { tabId, isTaken };
}

// What a transcript's rows reach in the desktop app (`ThreadSurface`): the
// threads and sub-agents they name, and the tabs that opening one, a mention,
// a preview or the plan goes to. All of it is the thread on screen's, for a
// side thread's or a sub-agent's transcript too, since their tabs open in it;
// but for the Browser tab, which is the one the transcript's own agent (`ownId`)
// uses.
// Kept stable between changes, so a streamed chunk doesn't re-render every
// row that reads it.
export function useThreadSurface(ownId: string | undefined): ThreadSurface {
  const { tabId, isTaken } = useAgentsTab(ownId);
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
      ResolveTabMention,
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
        tabId === undefined
          ? undefined
          : { onShow: () => void showTab(tabId), isTaken },
    }),
    [
      tabId,
      isTaken,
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
