import { useThreadStreamField } from "@ai-leash/client/threads";
import type { ThreadSurface } from "@ai-leash/ui/thread";
import { useMemo } from "react";
import { useSubAgents } from "@/data/subAgents";
import { api } from "@/lib/tauriApi";
import { useActiveCheckout } from "@/lib/useActiveCheckout";
import { useAppStore } from "@/store";
import { threadStreams } from "../../../data/threadStreams";
import { showThread } from "../showThread";
import ResolveThread from "./ResolveThread";

const onOpenThread = (id: string) => void showThread(id);

const onOpenAttachment = (id: string, isReveal: boolean) =>
  void api.openAttachment(id, isReveal).catch(() => {});

// What a transcript's rows reach in the desktop app (`ThreadSurface`): the
// threads and sub-agents they name, and the tabs that opening one, a mention,
// a preview or the plan goes to. All of it is the thread on screen's, for a
// side thread's or a sub-agent's transcript too, since their tabs open in it.
// Kept stable between changes, so a streamed chunk doesn't re-render every
// row that reads it.
export function useThreadSurface(): ThreadSurface {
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
    }),
    [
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
