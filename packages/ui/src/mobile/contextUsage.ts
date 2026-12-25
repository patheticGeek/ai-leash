import { formatTokenCount } from "@ai-leash/core/text";
import type { QuotaSnapshot } from "@ai-leash/core/types";
import type { ContextUsageProps } from "../composer/ContextUsage";

export interface Usage {
  // Null until a turn has said.
  usage: ContextUsageProps | null;
  // How much of its limits each agent's account has used, as far as it's known.
  quotas: readonly QuotaSnapshot[];
  // Only this one's.
  agentId?: string;
}

export const shownQuotas = ({ quotas, agentId }: Usage) =>
  quotas.filter(
    (q) => q.pools.length > 0 && (!agentId || q.agentId === agentId),
  );

/** Whether there's anything to say about what a thread has used. */
export const hasUsage = (props: Usage) =>
  props.usage !== null || shownQuotas(props).length > 0;

/** How full a thread's context is, out of 100; null when nobody knows how much
 * fits. */
export const contextPercent = ({
  usedTokens,
  contextLength,
}: ContextUsageProps): number | null =>
  contextLength
    ? Math.min(100, Math.round((usedTokens / contextLength) * 100))
    : null;

/** At the end of a row: "46%", or the tokens in it. */
export const contextFigure = (usage: ContextUsageProps) => {
  const percent = contextPercent(usage);
  return percent === null ? formatTokenCount(usage.usedTokens) : `${percent}%`;
};
