import { formatDateTime } from "@ai-leash/core/text";
import type {
  QuotaMeterView,
  QuotaPoolView,
  QuotaSnapshot,
} from "@ai-leash/core/types";
import { MeterBar } from "@ai-leash/ui/primitives";
import { Grid, GridSpan } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { Fragment } from "react";
import { useMinuteClock } from "@/hooks/useMinuteClock";
import {
  formatMeterFigure,
  formatResetShort,
  formatStatus,
  meterName,
  meterPercent,
  meterTone,
} from "./quota";

// One agent's account quota, compact, as it last reported it: one tight row
// per meter — its name, a thin bar, the figure (used / limit, or %) and when
// it resets — under a small heading per pool when the pool has more to say
// than its one meter's row (its state, a description, several meters). The
// columns line up across the whole snapshot. The nav panel card's hover card
// and Settings > Usage's Limits show the same thing.

const styles = stylex.create({
  // name | bar | figure | reset; the name truncates before the bar does.
  rows: {
    gridTemplateColumns:
      "minmax(0, max-content) minmax(2.5rem, 1fr) max-content max-content",
  },
});

function poolNote(pool: QuotaPoolView): string | null {
  const state =
    pool.state === "exhausted"
      ? "Used up"
      : pool.state === "unavailable"
        ? "Unavailable"
        : null;
  return [pool.description, state].filter(Boolean).join(" · ") || null;
}

/** A pool that's just its one meter under the same name: no heading. */
function isFolded(pool: QuotaPoolView): boolean {
  const [only] = pool.meters;
  if (pool.meters.length !== 1 || !only) return false;
  const same = (pool.label ?? pool.poolId) === meterName(only);
  // Its note can stand in for the bar only when there's no bar.
  return same && (!poolNote(pool) || meterPercent(only) === null);
}

function MeterRow({
  meter,
  note,
  now,
}: {
  meter: QuotaMeterView;
  note: string | null;
  now: number;
}) {
  const name = meterName(meter);
  const pct = meterPercent(meter);
  const status = formatStatus(meter);
  return (
    <>
      <Text type="supporting" color="secondary" maxLines={1}>
        {name}
      </Text>
      <VStack>
        {pct !== null ? (
          <MeterBar
            value={pct}
            variant={meterTone(meter)}
            label={status ? `${name}: ${status}` : name}
          />
        ) : (
          note && (
            <Text type="supporting" color="secondary" maxLines={1}>
              {note}
            </Text>
          )
        )}
      </VStack>
      <Text type="supporting" hasTabularNumbers justify="end">
        {formatMeterFigure(meter)}
      </Text>
      <Text type="supporting" color="secondary" hasTabularNumbers>
        {formatResetShort(meter, now)}
      </Text>
    </>
  );
}

function PoolRows({ pool, now }: { pool: QuotaPoolView; now: number }) {
  const note = poolNote(pool);
  if (isFolded(pool) && pool.meters[0])
    return <MeterRow meter={pool.meters[0]} note={note} now={now} />;
  return (
    <>
      <GridSpan columns="full">
        <HStack justify="between" gap={2}>
          <Text type="supporting" weight="medium" maxLines={1}>
            {pool.label ?? pool.poolId}
          </Text>
          {note && (
            <Text type="supporting" color="secondary" maxLines={1}>
              {note}
            </Text>
          )}
        </HStack>
      </GridSpan>
      {pool.meters.map((m) => (
        <MeterRow key={m.meterId} meter={m} note={null} now={now} />
      ))}
    </>
  );
}

export default function QuotaDetails({
  snapshot,
}: {
  snapshot: QuotaSnapshot;
}) {
  const now = useMinuteClock();
  return (
    <VStack gap={1.5}>
      <Grid columnGap={2} rowGap={1} align="center" xstyle={styles.rows}>
        {snapshot.pools.map((p) => (
          <Fragment key={p.poolId}>
            <PoolRows pool={p} now={now} />
          </Fragment>
        ))}
      </Grid>
      <Text type="supporting" color="secondary" hasTabularNumbers>
        As of {formatDateTime(snapshot.receivedAt)}
      </Text>
    </VStack>
  );
}
