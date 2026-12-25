import { formatTokenCount } from "@ai-leash/core/text";
import type { QuotaMeterView } from "@ai-leash/core/types";
import {
  formatMeterFigure,
  formatResetShort,
  meterName,
  meterPercent,
  meterTone,
} from "@ai-leash/core/workspace";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import type { ContextUsageProps } from "../composer/ContextUsage";
import MeterBar, { type MeterBarVariant } from "../primitives/MeterBar";
import { useHostClock } from "../thread/useHostClock";
import {
  contextFigure,
  contextPercent,
  shownQuotas,
  type Usage,
} from "./contextUsage";
import { PhoneSection } from "./PhoneRows";

const styles = stylex.create({
  meter: {
    paddingInline: spacingVars["--spacing-4"],
    paddingBlock: spacingVars["--spacing-3"],
  },
});

const contextTone = (percent: number): MeterBarVariant =>
  percent >= 90 ? "error" : percent >= 75 ? "warning" : "accent";

/** A thread's context as a bar, for under its figure. */
export function ContextBar({ usage }: { usage: ContextUsageProps }) {
  const percent = contextPercent(usage);
  return percent === null ? null : (
    <MeterBar value={percent} variant={contextTone(percent)} thickness={4} />
  );
}

// Parts of a sheet: how full a thread's context is, and how much of its limits
// an agent has used, a bar for each.
export function UsageParts(props: Usage) {
  const { usage, agentId } = props;
  const now = useHostClock(60_000);
  const percent = usage && contextPercent(usage);
  return (
    <>
      {usage && (
        <Meter
          name="This thread's context"
          figure={contextFigure(usage)}
          percent={percent}
          tone={percent === null ? "accent" : contextTone(percent)}
          note={
            usage.contextLength
              ? `${formatTokenCount(usage.usedTokens)} of ${formatTokenCount(usage.contextLength)} tokens`
              : "tokens"
          }
        />
      )}
      {shownQuotas(props).map((quota) => (
        <PhoneSection
          key={quota.agentId}
          title={agentId ? "Limits" : `${quota.agentLabel} limits`}
        >
          {quota.pools.flatMap((pool) =>
            pool.meters.map((meter) => (
              <Meter
                key={`${pool.poolId} ${meter.meterId}`}
                name={nameOf(meter, pool.label, pool.meters.length)}
                figure={formatMeterFigure(meter) ?? ""}
                percent={meterPercent(meter)}
                tone={meterTone(meter)}
                note={capitalized(formatResetShort(meter, now))}
              />
            )),
          )}
        </PhoneSection>
      ))}
    </>
  );
}

const capitalized = (text: string | null) =>
  text && text[0].toUpperCase() + text.slice(1);

function nameOf(
  meter: QuotaMeterView,
  pool: string | undefined | null,
  count: number,
): string {
  const name = meterName(meter);
  if (!pool || pool === name) return name;
  return count === 1 ? pool : `${pool}, ${name}`;
}

function Meter({
  name,
  figure,
  percent,
  tone,
  note,
}: {
  name: string;
  figure: string;
  percent: number | null;
  tone: MeterBarVariant;
  note: string | null;
}) {
  return (
    <VStack gap={2} xstyle={styles.meter}>
      <HStack gap={3} align="center">
        <StackItem size="fill">
          <Text maxLines={1}>{name}</Text>
        </StackItem>
        <Text hasTabularNumbers textWrap="nowrap">
          {figure}
        </Text>
      </HStack>
      {percent !== null && (
        <MeterBar
          value={percent}
          variant={tone}
          thickness={4}
          label={`${name}: ${figure}`}
        />
      )}
      {note && (
        <Text type="supporting" color="secondary">
          {note}
        </Text>
      )}
    </VStack>
  );
}
