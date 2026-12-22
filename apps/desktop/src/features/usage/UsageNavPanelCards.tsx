import { navPanelAgentIds } from "@ai-leash/core/workspace";
import { UsageCards } from "@ai-leash/ui/panels";
import { usePreference } from "@/data/preferences";
import { useQuotaSnapshots } from "@/data/usage";
import { useMinuteClock } from "@/hooks/useMinuteClock";
import { useAgentName } from "./useAgentName";

// The foot of the nav panel, in Settings' own list just above it (Settings >
// Usage's "Show usage in the nav panel"): a card per agent chosen under Limits
// ("Show in nav panel", at most two; the first two until chosen) that has sent
// a quota snapshot, in the order they were checked.
export default function UsageNavPanelCards() {
  const isShown = usePreference("showUsageInSidebar");
  const chosen = usePreference("sidebarUsageAgents");
  const snapshots = useQuotaSnapshots();
  const agentName = useAgentName();
  const now = useMinuteClock();
  if (!isShown) return null;
  const shown = navPanelAgentIds(snapshots, chosen);
  return (
    <UsageCards
      now={now}
      agents={shown
        .flatMap((id) => snapshots.find((s) => s.agentId === id) ?? [])
        .map((snapshot) => ({
          name: agentName(snapshot.agentId, snapshot.agentLabel),
          snapshot,
        }))}
    />
  );
}
