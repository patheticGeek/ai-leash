import { spendFigures } from "@ai-leash/core/transcript";
import { SubAgentsPanel } from "@ai-leash/ui/panels";
import { useEffect, useState } from "react";
import { useSubAgentsQuery } from "@/data/subAgents";
import { useOwnerUsage } from "@/data/usage";
import { api } from "../../../lib/tauriApi";
import { useAppStore } from "../../../store";

// The side panel's Sub-agents tab: the focused thread's sub-agents, in
// `SubAgentsPanel`.
export default function SubAgentsTab() {
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const { jobs, isLoading, error, refetch } = useSubAgentsQuery(activeThreadId);
  const openThreadTab = useAppStore((s) => s.openThreadTab);
  const deleteSubAgentJob = useAppStore((s) => s.deleteSubAgentJob);
  // Each sub-agent's own spend, from its own ledger rows.
  const usage = useOwnerUsage(activeThreadId);

  // Ticks once a second so a running job's "running for" duration keeps
  // advancing, and a rate limit's "resets" turns to "reset" — only while
  // something runs or is rate limited, since otherwise every finished row
  // is fixed and nothing needs to re-render.
  const isTicking = jobs.some(
    (j) => j.status === "running" || j.rateLimitResetAt != null,
  );
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!isTicking) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [isTicking]);

  return (
    <SubAgentsPanel
      subAgents={jobs}
      // Each reported unit on its own, as in the turn footers; no total.
      spend={Object.fromEntries(
        jobs.map((j) => [
          j.subThreadId,
          spendFigures(usage?.subAgents[j.subThreadId] ?? null).join(" · "),
        ]),
      )}
      now={now}
      isLoading={isLoading}
      error={error}
      onRetry={() => void refetch()}
      onOpen={(j) => openThreadTab(j.subThreadId, j.description)}
      onStop={(j) => void api.cancelPrompt(j.subThreadId)}
      onDelete={(j) => {
        if (activeThreadId) deleteSubAgentJob(activeThreadId, j.subThreadId);
      }}
    />
  );
}
