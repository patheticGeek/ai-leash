import { NO_PLANS, shownProposal } from "../../lib/chatPlans";
import { planRequestFor, useAppStore } from "../../store";
import { setChatStreamError } from "../chat/chatStreams";
import { useChatStreamField } from "../chat/hooks/useChatStream";
import PlanView from "./PlanView";

// The side panel's Plan tab: the active chat's plan-mode proposal, from its
// stream (`plans.proposal`, `lib/chatPlans.ts`), with Approve / Reject on it
// while the agent waits (`planRequestFor`). It opens by itself when a plan
// arrives for approval (`addPendingPermission` → `openPlanTab`), and a
// plan's transcript row opens it too. Per chat: the panel's tabs are the
// chat's own, and this reads whichever chat is on screen. An answer that
// doesn't reach the agent shows in the chat's error banner, as a
// permission prompt's does.
export default function PlanTab() {
  const sessionId = useAppStore((s) => s.activeSessionId);
  const plans = useChatStreamField(sessionId, "plans") ?? NO_PLANS;
  const request = useAppStore((s) => planRequestFor(s, sessionId));
  const answerPermission = useAppStore((s) => s.answerPermission);
  return (
    <PlanView
      proposal={shownProposal(plans, request)}
      requestId={request?.id ?? null}
      onAnswer={(approved, feedback) => {
        if (!request || !sessionId) return;
        answerPermission(request.id, approved, feedback).catch((e: unknown) =>
          setChatStreamError(sessionId, String(e)),
        );
      }}
    />
  );
}
