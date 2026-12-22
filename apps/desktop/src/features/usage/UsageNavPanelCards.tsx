import { MeterBar } from "@ai-leash/ui/primitives";
import { Card } from "@astryxdesign/core/Card";
import { HoverCard } from "@astryxdesign/core/HoverCard";
import { HStack } from "@astryxdesign/core/HStack";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { usePreference } from "@/data/preferences";
import { useQuotaSnapshots } from "@/data/usage";
import QuotaDetails from "./QuotaDetails";
import {
  meterPercent,
  meterTone,
  navPanelAgentIds,
  primaryMeters,
} from "./quota";
import { useAgentName } from "./useAgentName";

const styles = stylex.create({
  // Equal shares of the row, however long an agent's name is.
  // At most half the row (less half the gap), so a lone card doesn't
  // stretch the nav panel's full width.
  slot: {
    minWidth: 0,
    flexBasis: 0,
    maxWidth: `calc(50% - ${spacingVars["--spacing-2"]} / 2)`,
  },
  // Wide enough for a meter's row on one line: name, bar, figure, reset.
  card: { width: "20rem" },
});

// The foot of the nav panel, in Settings' own list just above it (Settings > Usage's "Show usage in
// the nav panel"): one small outlined card per agent chosen under Limits
// ("Show in nav panel", at most two; the first two until chosen) that has sent
// a quota snapshot, side by side, in Limits' order. A card holds only the agent's name and one thin
// bar per meter the agent marked primary, in its order — no times, labels
// or figures; a bar turns amber when the agent warns and red once the limit
// is reached. The cards in the row are all as tall as the tallest, so a
// one-bar card lines up with a two-bar one. Hovering a card shows everything,
// compact: one line per meter (`QuotaDetails`).
export default function UsageNavPanelCards() {
  const isShown = usePreference("showUsageInSidebar");
  const chosen = usePreference("sidebarUsageAgents");
  const snapshots = useQuotaSnapshots();
  const agentName = useAgentName();
  const shown = navPanelAgentIds(snapshots, chosen);
  const cards = snapshots
    .filter((snapshot) => shown.includes(snapshot.agentId))
    .map((snapshot) => ({ snapshot, meters: primaryMeters(snapshot) }))
    .filter((c) => c.meters.length > 0);
  if (!isShown || cards.length === 0) return null;
  return (
    <HStack gap={2} align="stretch" paddingBlockEnd={1}>
      {cards.map(({ snapshot, meters }) => {
        const name = agentName(snapshot.agentId, snapshot.agentLabel);
        return (
          <StackItem key={snapshot.agentId} size="fill" xstyle={styles.slot}>
            <HoverCard
              label={`${name} usage`}
              placement="above"
              alignment="start"
              xstyle={styles.card}
              content={
                <VStack gap={1.5}>
                  <Text type="supporting" weight="medium">
                    {name}
                  </Text>
                  <QuotaDetails snapshot={snapshot} />
                </VStack>
              }
            >
              <Card padding={2} width="100%" height="100%">
                <VStack gap={1.5}>
                  <Text type="supporting" color="secondary" maxLines={1}>
                    {name}
                  </Text>
                  {meters.map((m) => (
                    <MeterBar
                      key={m.meterId}
                      value={meterPercent(m) ?? 0}
                      variant={meterTone(m)}
                    />
                  ))}
                </VStack>
              </Card>
            </HoverCard>
          </StackItem>
        );
      })}
    </HStack>
  );
}
