import { spendFigures } from "@ai-leash/core/transcript";
import { SubAgentsPanel } from "@ai-leash/ui/panels";
import { useEffect, useState } from "react";
import { useThreadRows } from "@/data/threads";
import { useSubAgentUsage } from "@/data/usage";
import { host } from "../../../lib/hostApi";
import { useAppStore } from "../../../store";
import { useShownSubAgents } from "../../thread/hooks/useShownSubAgents";

// The side panel's Sub-agents tab: the focused thread's sub-agents and its
// side threads', in `SubAgentsPanel`.
export default function SubAgentsTab() {
  const { jobs, ownerIds, sideThreadIds, isLoading, error, refetch } =
    useShownSubAgents();
  const openThreadTab = useAppStore((s) => s.openThreadTab);
  const deleteSubAgentJob = useAppStore((s) => s.deleteSubAgentJob);
  // Each sub-agent's own spend, from its own ledger rows.
  const usage = useSubAgentUsage(ownerIds);
  // Which side thread a sub-agent is from, by that thread's title.
  const sideRows = useThreadRows(sideThreadIds);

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
          spendFigures(usage[j.subThreadId] ?? null).join(" · "),
        ]),
      )}
      origin={Object.fromEntries(
        sideThreadIds.map((id, i) => {
          const title = sideRows[i]?.title;
          return [id, title ? `Side thread “${title}”` : "Side thread"];
        }),
      )}
      now={now}
      isLoading={isLoading}
      error={error}
      onRetry={() => void refetch()}
      onOpen={(j) => openThreadTab(j.subThreadId, j.description)}
      onStop={(j) => void host.compose.stop(j.subThreadId)}
      onDelete={(j) => void deleteSubAgentJob(j.ownerThreadId, j.subThreadId)}
    />
  );
}
