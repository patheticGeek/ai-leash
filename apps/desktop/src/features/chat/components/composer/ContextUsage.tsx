import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { HoverCard } from "@astryxdesign/core/HoverCard";
import { HStack } from "@astryxdesign/core/HStack";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { formatTokenCount } from "@/lib/format";
import type { UsageTotals } from "@/lib/generated/chatEvents";
import ProgressRing from "@/ui/ProgressRing";
import { shortSpend, spendFigures, tokenRows } from "../../usageFigures";

const styles = stylex.create({
  card: { width: "15rem" },
});

export interface ContextUsageProps {
  /** Tokens in the context window now; null when the agent hasn't said. */
  usedTokens: number | null;
  contextLength: number | null;
  /** What the chat has used so far (the usage ledger), if anything. */
  totals: UsageTotals | null;
}

// The composer's context meter, beside Send: a ring for how full the
// active model's context window is, and one short figure — what the chat has
// spent if the agent reported a cost ("$1.24", "3 premium requests"), else
// how full the context is ("62%"), else the tokens in it. Hover (or focus)
// for everything: the context numbers, and the chat's totals — tokens by
// dimension and each cost unit on its own line, never added together. Only
// rendered by `ChatComposer` when there's something to show.
export default function ContextUsage({
  usedTokens,
  contextLength,
  totals,
}: ContextUsageProps) {
  // A 0 context length is treated as unknown rather than dividing by zero.
  const usagePct =
    usedTokens !== null && contextLength
      ? Math.min(100, (usedTokens / contextLength) * 100)
      : null;
  const variant =
    usagePct !== null && usagePct >= 90
      ? "error"
      : usagePct !== null && usagePct >= 75
        ? "warning"
        : "accent";
  const spend = shortSpend(totals);
  const spent = spendFigures(totals);
  const tokens = tokenRows(totals?.tokens);
  const context =
    usagePct !== null
      ? `${Math.round(usagePct)}% of context used`
      : usedTokens !== null
        ? `${formatTokenCount(usedTokens)} tokens in context`
        : null;
  const short =
    spend ??
    (usagePct !== null
      ? `${Math.round(usagePct)}%`
      : usedTokens !== null
        ? formatTokenCount(usedTokens)
        : "");
  const label = [context, spent.length > 0 ? spent.join(", ") : null]
    .filter(Boolean)
    .join(" · ");

  return (
    <HoverCard
      label="Usage"
      placement="above"
      alignment="end"
      focusTrigger="always"
      delay={0}
      hideDelay={0}
      xstyle={styles.card}
      content={
        <VStack gap={3}>
          {usedTokens !== null && (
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
          )}
          {usedTokens !== null && totals && <Divider />}
          {totals && (
            <VStack gap={2}>
              <Text weight="medium">
                This chat · {totals.turns} turn{totals.turns === 1 ? "" : "s"}
              </Text>
              {tokens.map(([name, value]) => (
                <HStack key={name} justify="between">
                  <Text type="supporting" color="secondary">
                    {name} tokens
                  </Text>
                  <Text type="supporting" hasTabularNumbers>
                    {value}
                  </Text>
                </HStack>
              ))}
              {spent.map((figure) => (
                <Text key={figure} type="supporting" hasTabularNumbers>
                  {figure}
                </Text>
              ))}
            </VStack>
          )}
        </VStack>
      }
    >
      <Button
        variant="ghost"
        size="sm"
        label={label || "Usage"}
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
