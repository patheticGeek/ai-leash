import { formatTokenCount } from "@ai-leash/core/text";
import { Button } from "@astryxdesign/core/Button";
import { HoverCard } from "@astryxdesign/core/HoverCard";
import { HStack } from "@astryxdesign/core/HStack";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { ProgressRing } from "../primitives";
import { composerControl } from "./composerControl";

const styles = stylex.create({
  card: { width: "14rem" },
});

export interface ContextUsageProps {
  /** Tokens in the context window now. */
  usedTokens: number;
  contextLength: number | null;
}

// The composer's context meter, beside Send: a ring for how full the
// active model's context window is and one short figure — how full it is
// ("62%"), or the tokens in it when the window's size is unknown. Hover (or
// focus) for the exact numbers. Only context: the thread's spend is
// on its row's hover card in the nav panel. `ComposerView` renders it only
// when the agent has reported context usage.
export default function ContextUsage({
  usedTokens,
  contextLength,
}: ContextUsageProps) {
  // A 0 context length is treated as unknown rather than dividing by zero.
  const usagePct = contextLength
    ? Math.min(100, (usedTokens / contextLength) * 100)
    : null;
  const variant =
    usagePct !== null && usagePct >= 90
      ? "error"
      : usagePct !== null && usagePct >= 75
        ? "warning"
        : "accent";
  const short =
    usagePct !== null
      ? `${Math.round(usagePct)}%`
      : formatTokenCount(usedTokens);
  const label =
    usagePct !== null
      ? `${Math.round(usagePct)}% of context used`
      : `${formatTokenCount(usedTokens)} tokens in context`;

  return (
    <HoverCard
      label="Context usage"
      placement="above"
      alignment="end"
      focusTrigger="always"
      delay={0}
      hideDelay={0}
      xstyle={styles.card}
      content={
        <VStack gap={2}>
          <Text weight="medium">Context</Text>
          <ProgressBar
            label="Context used"
            isLabelHidden
            value={usagePct ?? 0}
            variant={variant}
          />
          <HStack justify="between">
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {formatTokenCount(usedTokens)} used
            </Text>
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {contextLength ? formatTokenCount(contextLength) : "?"} total
            </Text>
          </HStack>
        </VStack>
      }
    >
      <Button
        {...composerControl}
        variant="ghost"
        size="sm"
        label={label}
        icon={
          usagePct !== null ? (
            <ProgressRing value={usagePct} variant={variant} size={14} />
          ) : undefined
        }
      >
        {short}
      </Button>
    </HoverCard>
  );
}
