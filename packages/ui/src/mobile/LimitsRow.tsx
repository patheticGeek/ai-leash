import type { QuotaMeterView, QuotaSnapshot } from "@ai-leash/core/types";
import {
  formatMeterFigure,
  formatResetShort,
  formatWindowShort,
  mainMeter,
  meterPercent,
  meterTone,
} from "@ai-leash/core/workspace";
import { Button } from "@astryxdesign/core/Button";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import MeterBar from "../primitives/MeterBar";
import { useHostClock } from "../thread/useHostClock";
import { PhoneSheet } from "./PhoneSheet";
import { phoneSizes } from "./phone.stylex";
import { UsageParts } from "./UsageParts";

const styles = stylex.create({
  measured: { containerType: "inline-size" },
  row: {
    height: phoneSizes.quietRow,
    paddingInline: spacingVars["--spacing-2"],
  },
  // All of the button's width, which its label doesn't take by itself.
  agents: { width: `calc(100cqw - 2 * ${spacingVars["--spacing-2"]})` },
  // As wide as what it says, and then an equal share of what's left.
  agent: { flexGrow: 1, flexShrink: 1, flexBasis: "auto", minWidth: 0 },
  // Has no say in how wide that is: an SVG would ask for 300px.
  bar: { width: 0, minWidth: "100%" },
  // The name is cut, never the figure.
  name: { minWidth: 0 },
  figure: { flexShrink: 0 },
  warning: { color: colorVars["--color-text-warning"] },
  error: { color: colorVars["--color-text-error"] },
});

/** "5h 62%"; at the limit when that's over: "5h resets in 40m". */
function figureOf(meter: QuotaMeterView, now: number): string {
  const percent = meterPercent(meter);
  const reset =
    meter.status === "exceeded" ? formatResetShort(meter, now) : null;
  const used =
    percent === null ? formatMeterFigure(meter) : `${Math.round(percent)}%`;
  return [formatWindowShort(meter.window), reset ?? used]
    .filter(Boolean)
    .join(" ");
}

// How much of its main limit each of these agents has used, on one line over
// Home's buttons: the nav panel's cards, with the figure in place of their hover
// card. In amber once the agent warns, in red at the limit, with when that's over.
// The whole row opens the rest (`LimitsSheet`).
export function LimitsRow({
  agents,
  isOpen,
  onOpen,
}: {
  // Two at most: more have no room (`navPanelAgentIds`).
  agents: readonly QuotaSnapshot[];
  isOpen: boolean;
  onOpen: () => void;
}) {
  const now = useHostClock(60_000);
  const shown = agents.flatMap((agent) => {
    const meter = mainMeter(agent);
    return meter
      ? [
          {
            id: agent.agentId,
            name: agent.agentLabel,
            figure: figureOf(meter, now),
            percent: meterPercent(meter) ?? 0,
            tone: meterTone(meter),
          },
        ]
      : [];
  });
  if (shown.length === 0) return null;
  const said = shown.map(({ name, figure }) => `${name} ${figure}`).join(", ");
  return (
    <VStack xstyle={styles.measured}>
      <Button
        variant="ghost"
        size="lg"
        width="100%"
        label={`Limits: ${said}`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={onOpen}
        xstyle={styles.row}
      >
        <HStack gap={4} align="center" xstyle={styles.agents}>
          {shown.map(({ id, name, figure, percent, tone }) => (
            <StackItem key={id} xstyle={styles.agent}>
              <VStack gap={1}>
                <HStack gap={2} justify="between">
                  <Text
                    type="supporting"
                    color="secondary"
                    maxLines={1}
                    hasTruncateTooltip={false}
                    xstyle={styles.name}
                  >
                    {name}
                  </Text>
                  <Text
                    type="supporting"
                    color="secondary"
                    textWrap="nowrap"
                    hasTabularNumbers
                    xstyle={[
                      styles.figure,
                      tone === "warning" && styles.warning,
                      tone === "error" && styles.error,
                    ]}
                  >
                    {figure}
                  </Text>
                </HStack>
                <StackItem xstyle={styles.bar}>
                  <MeterBar value={percent} variant={tone} />
                </StackItem>
              </VStack>
            </StackItem>
          ))}
        </HStack>
      </Button>
    </VStack>
  );
}

// Every agent's limits, those too that the row leaves out.
export function LimitsSheet({
  isOpen,
  onClose,
  quotas,
}: {
  isOpen: boolean;
  onClose: () => void;
  quotas: readonly QuotaSnapshot[];
}) {
  return (
    <PhoneSheet isOpen={isOpen} onClose={onClose} title="Limits">
      <UsageParts usage={null} quotas={quotas} />
    </PhoneSheet>
  );
}
