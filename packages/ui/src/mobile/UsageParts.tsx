import { formatTokenCount } from "@ai-leash/core/text";
import type { AgentQuota } from "@ai-leash/core/types";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { ContextUsageProps } from "../composer/ContextUsage";
import { QuotaDetails } from "../panels/QuotaDetails";
import { useHostClock } from "../thread/useHostClock";
import { SheetPart } from "./SheetPart";

export interface UsagePartsProps {
  // Null until a turn has said.
  usage: ContextUsageProps | null;
  // How much of its limits each agent's account has used, as far as it's known.
  quotas: readonly AgentQuota[];
  // Only this one's. Left out, each has its name over it.
  agentId?: string;
}

// Parts of a sheet: how full a thread's context is, and how much of its limits
// an agent has used, as the desktop's composer and nav panel show them.
export function UsageParts({ usage, quotas, agentId }: UsagePartsProps) {
  const now = useHostClock(60_000);
  const shown = quotas.filter(
    (q) => q.pools.length > 0 && (!agentId || q.agent.id === agentId),
  );
  return (
    <>
      {usage && (
        <HStack justify="between" align="center">
          <Text type="supporting" color="secondary">
            Context
          </Text>
          <Text type="supporting" hasTabularNumbers>
            {usageText(usage)}
          </Text>
        </HStack>
      )}
      {shown.map((quota) => (
        <SheetPart
          key={quota.agent.id}
          label={agentId ? "Limits" : `${quota.agent.name} limits`}
        >
          <QuotaDetails quota={quota} now={now} />
        </SheetPart>
      ))}
    </>
  );
}

function usageText({ usedTokens, contextLength }: ContextUsageProps) {
  const used = formatTokenCount(usedTokens);
  if (!contextLength) return `${used} tokens`;
  const percent = Math.min(100, Math.round((usedTokens / contextLength) * 100));
  return `${percent}% · ${used} of ${formatTokenCount(contextLength)}`;
}
