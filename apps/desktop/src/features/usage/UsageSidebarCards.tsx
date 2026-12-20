import { Card } from "@astryxdesign/core/Card";
import { HoverCard } from "@astryxdesign/core/HoverCard";
import { HStack } from "@astryxdesign/core/HStack";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { usePreference } from "@/data/preferences";
import { useQuotaSnapshots } from "@/data/usage";
import MeterBar from "@/ui/MeterBar";
import QuotaDetails from "./QuotaDetails";
import { meterPercent, meterTone, primaryMeters } from "./quota";
import { useAgentName } from "./useAgentName";

const styles = stylex.create({
  // Equal shares of the row, however long an agent's name is.
  slot: { minWidth: 0, flexBasis: 0 },
  card: { width: "18rem" },
});

// The foot of the sidebar, above Settings (Settings > Usage's "Show usage in
// the sidebar"): one small outlined card per agent that has sent a quota
// snapshot, side by side. A card holds only the agent's name and one thin
// bar per meter the agent marked primary, in its order — no times, labels
// or figures; a bar turns amber when the agent warns and red once the limit
// is reached. Hovering a card shows everything (`QuotaDetails`).
export default function UsageSidebarCards() {
  const isShown = usePreference("showUsageInSidebar");
  const snapshots = useQuotaSnapshots();
  const agentName = useAgentName();
  const cards = snapshots
    .map((snapshot) => ({ snapshot, meters: primaryMeters(snapshot) }))
    .filter((c) => c.meters.length > 0);
  if (!isShown || cards.length === 0) return null;
  return (
    <HStack gap={2} paddingInline={2} paddingBlock={2}>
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
                <VStack gap={3}>
                  <Text weight="medium">{name}</Text>
                  <QuotaDetails snapshot={snapshot} />
                </VStack>
              }
            >
              <Card padding={2} width="100%">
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
