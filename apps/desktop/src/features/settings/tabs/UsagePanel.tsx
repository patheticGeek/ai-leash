import { type Period, periodRange } from "@ai-leash/core/workspace";
import { UsageSettings } from "@ai-leash/ui/settings";
import { useState } from "react";
import { usePreferences, useSetPreferences } from "@/data/preferences";
import { useQuotaSnapshots, useUsageReport } from "@/data/usage";
import { useAgentName } from "@/features/usage/useAgentName";
import { useMinuteClock } from "@/hooks/useMinuteClock";

export default function UsagePanel() {
  const [period, setPeriod] = useState<Period>("week");
  // Fixed while the page is open: the range's ends are whole hours or days.
  const [openedAt] = useState(() => Date.now());
  const range = periodRange(period, openedAt);
  const report = useUsageReport(range.from, range.to);
  const values = usePreferences("showUsageInSidebar", "sidebarUsageAgents");
  const setPreferences = useSetPreferences();
  const snapshots = useQuotaSnapshots();
  const agentName = useAgentName();
  const now = useMinuteClock();

  return (
    <UsageSettings
      values={values}
      onChange={setPreferences}
      snapshots={snapshots}
      agentName={agentName}
      now={now}
      spend={{ period, onPeriodChange: setPeriod, range, ...report }}
    />
  );
}
