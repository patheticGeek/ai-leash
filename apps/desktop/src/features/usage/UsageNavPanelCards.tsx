import { navPanelAgentIds } from "@ai-leash/core/workspace";
import { UsageCards } from "@ai-leash/ui/panels";
import { usePreference } from "@/data/preferences";
import { useQuotas } from "@/data/usage";
import { useMinuteClock } from "@/hooks/useMinuteClock";
import { useAgentName } from "./useAgentName";

// The foot of the nav panel, in Settings' own list just above it (Settings >
// Usage's "Show usage in the nav panel"): a card per agent chosen under Limits
// ("Show in nav panel", at most two; the first two until chosen) that has sent
// its quota, in the order they were checked.
export default function UsageNavPanelCards() {
  const isShown = usePreference("showUsageInSidebar");
  const chosen = usePreference("sidebarUsageAgents");
  const quotas = useQuotas();
  const agentName = useAgentName();
  const now = useMinuteClock();
  if (!isShown) return null;
  const shown = navPanelAgentIds(quotas, chosen);
  return (
    <UsageCards
      now={now}
      agents={shown
        .flatMap((id) => quotas.find((q) => q.agent.id === id) ?? [])
        .map((quota) => ({
          name: agentName(quota.agent.id, quota.agent.name),
          quota,
        }))}
    />
  );
}
