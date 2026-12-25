import type { QuotaSnapshot } from "@ai-leash/core/types";
import {
  MAX_NAV_PANEL_AGENTS,
  mainMeter,
  navPanelAgentIds,
  toggleNavPanelAgent,
} from "@ai-leash/core/workspace";
import { VStack } from "@astryxdesign/core/Stack";
import { Gauge } from "lucide-react";
import { useHostClock } from "../thread/useHostClock";
import { limitFigure } from "./limitFigure";
import { PhoneNote, PhoneSection, SwitchRow } from "./PhoneRows";

// Which of a computer's agents have their limits on Home while that shows it: the
// desktop's preference for the foot of its nav panel.
export function HomeLimits({
  quotas,
  chosen,
  onChange,
  offlineName,
}: {
  // Every agent of the computer that has reported its limits.
  quotas: readonly QuotaSnapshot[];
  // Null until some are picked.
  chosen: string[] | null;
  onChange: (agentIds: string[]) => void;
  // The computer's, while it can't be asked.
  offlineName?: string;
}) {
  const now = useHostClock(60_000);
  const agents = quotas.flatMap((quota) => {
    const meter = mainMeter(quota);
    return meter ? [{ ...quota, figure: limitFigure(meter, now) }] : [];
  });
  const shown = navPanelAgentIds(agents, chosen);
  const isFull = shown.length >= MAX_NAV_PANEL_AGENTS;
  // Those that say nothing now stay picked.
  const quiet = (chosen ?? []).filter(
    (id) => !agents.some((a) => a.agentId === id),
  );
  return (
    <PhoneSection title="Limits on Home">
      <VStack role="group" aria-label="Agents with limits on Home">
        {agents.map(({ agentId, agentLabel, figure }) => {
          const isShown = shown.includes(agentId);
          const hasNoRoom = isFull && !isShown;
          return (
            <SwitchRow
              key={agentId}
              label={agentLabel}
              icon={Gauge}
              description={
                hasNoRoom
                  ? `Home shows ${MAX_NAV_PANEL_AGENTS} at most: turn one off first.`
                  : figure
              }
              value={isShown}
              isDisabled={hasNoRoom}
              onChange={(isOn) =>
                onChange([
                  ...toggleNavPanelAgent(shown, agentId, isOn),
                  ...quiet,
                ])
              }
            />
          );
        })}
      </VStack>
      <PhoneNote>
        {offlineName && agents.length === 0
          ? `The agents are listed while ${offlineName} is connected.`
          : `Home shows ${MAX_NAV_PANEL_AGENTS} at most. An agent is listed once it reports its limits.`}
      </PhoneNote>
    </PhoneSection>
  );
}
