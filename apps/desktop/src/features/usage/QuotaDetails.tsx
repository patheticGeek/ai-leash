import { HStack } from "@astryxdesign/core/HStack";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { formatDateTime } from "@/lib/format";
import type {
  QuotaMeterView,
  QuotaPoolView,
  QuotaSnapshot,
} from "@/lib/generated/chatEvents";
import {
  formatMeterAmount,
  formatReset,
  formatStatus,
  formatWindow,
  meterPercent,
  meterTone,
} from "./quota";

// One agent's account quota in full, as it last reported it: every pool and
// meter, each meter's bar, figures, window and reset, and when the snapshot
// came in. The sidebar card's hover card and Settings > Usage's Limits show
// the same thing.

function Meter({ meter }: { meter: QuotaMeterView }) {
  const pct = meterPercent(meter);
  const name = meter.label ?? meter.meterId;
  const facts = [
    pct !== null ? `${Math.round(pct * 10) / 10}% used` : null,
    formatMeterAmount(meter),
    formatWindow(meter.window) && `${formatWindow(meter.window)} window`,
  ].filter(Boolean);
  const status = formatStatus(meter);
  const reset = formatReset(meter);
  return (
    <VStack gap={1}>
      <HStack justify="between" gap={2}>
        <Text type="supporting">{name}</Text>
        {status && (
          <Text type="supporting" color="secondary">
            {status}
          </Text>
        )}
      </HStack>
      {pct !== null && (
        <ProgressBar
          label={name}
          isLabelHidden
          value={Math.min(100, pct)}
          variant={meterTone(meter)}
        />
      )}
      {facts.length > 0 && (
        <Text type="supporting" color="secondary" hasTabularNumbers>
          {facts.join(" · ")}
        </Text>
      )}
      {reset && (
        <Text type="supporting" color="secondary" hasTabularNumbers>
          {reset}
        </Text>
      )}
    </VStack>
  );
}

function Pool({ pool }: { pool: QuotaPoolView }) {
  const state =
    pool.state === "exhausted"
      ? "Used up"
      : pool.state === "unavailable"
        ? "Unavailable"
        : null;
  return (
    <VStack gap={2}>
      <HStack justify="between" gap={2}>
        <Text weight="medium">{pool.label ?? pool.poolId}</Text>
        {state && (
          <Text type="supporting" color="secondary">
            {state}
          </Text>
        )}
      </HStack>
      {pool.description && (
        <Text type="supporting" color="secondary">
          {pool.description}
        </Text>
      )}
      {pool.meters.map((m) => (
        <Meter key={m.meterId} meter={m} />
      ))}
    </VStack>
  );
}

export default function QuotaDetails({
  snapshot,
}: {
  snapshot: QuotaSnapshot;
}) {
  return (
    <VStack gap={4}>
      {snapshot.pools.map((p) => (
        <Pool key={p.poolId} pool={p} />
      ))}
      <Text type="supporting" color="secondary" hasTabularNumbers>
        As of {formatDateTime(snapshot.receivedAt)}
      </Text>
    </VStack>
  );
}
