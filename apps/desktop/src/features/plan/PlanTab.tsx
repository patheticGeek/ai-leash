import { useThreadStreamField } from "@ai-leash/client/threads";
import { NO_PLANS, shownProposal } from "@ai-leash/core/transcript";
import { PlanView } from "@ai-leash/ui/thread";
import { threadStreams } from "../../data/threadStreams";
import { planRequestFor, useAppStore } from "../../store";
import { focusComposerAfterAnswer } from "../thread/containers/focusComposerAfterAnswer";

// The side panel's Plan tab: the active thread's plan-mode proposal, from its
// stream (`plans.proposal`, `threadPlans.ts` in `@ai-leash/core/transcript`),
// with Approve / Reject on it while the agent waits (`planRequestFor`). It
// opens by itself when a plan arrives for approval (`addPendingPermission` →
// `openPlanTab`), and a plan's transcript row opens it too. Per thread: the
// panel's tabs are the thread's own, and this reads whichever thread is on
// screen. An answer that doesn't reach the agent shows in the thread's error
// banner, as a permission prompt's does.
export default function PlanTab() {
  const threadId = useAppStore((s) => s.activeThreadId);
  const plans =
    useThreadStreamField(threadStreams, threadId, "plans") ?? NO_PLANS;
  const request = useAppStore((s) => planRequestFor(s, threadId));
  const answerPermission = useAppStore((s) => s.answerPermission);
  return (
    <PlanView
      proposal={shownProposal(plans, request)}
      requestId={request?.id ?? null}
      onAnswer={(approved, feedback) => {
        if (!request || !threadId) return;
        answerPermission(request.id, approved, { feedback }).catch(
          (e: unknown) => threadStreams.setError(threadId, String(e)),
        );
      }}
      onAnswered={focusComposerAfterAnswer}
    />
  );
}
