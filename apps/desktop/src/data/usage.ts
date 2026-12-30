import { everyPage } from "@ai-leash/core/host";
import type {
  AgentQuota,
  OwnerUsage,
  SpendRow,
  UsageTotals,
} from "@ai-leash/core/types";
import { withQuota } from "@ai-leash/core/workspace";
import {
  type QueryClient,
  queryOptions,
  skipToken,
  type UseQueryResult,
  useQueries,
  useQuery,
} from "@tanstack/react-query";
import { host } from "../lib/host";
import { queryClient } from "../lib/queryClient";
import { qk } from "./keys";

const NO_QUOTAS: AgentQuota[] = [];
const NO_ROWS: SpendRow[] = [];

const QUOTAS = queryOptions<AgentQuota[]>({
  queryKey: qk.quotas,
  queryFn: skipToken,
  gcTime: Number.POSITIVE_INFINITY,
});

/** What each agent last said of its account's quota, also before a restart. */
export function useQuotas(): AgentQuota[] {
  return useQuery(QUOTAS).data ?? NO_QUOTAS;
}

// Marks what adds up threads' usage (a thread's hover card, its sub-agents,
// Settings > Usage) out of date, so it's read again: now if it's showing,
// else the next time it is.
export function invalidateUsage(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: ({ queryKey }) =>
      queryKey[0] === "usage" &&
      (queryKey[1] === "owner" || queryKey[1] === "report"),
  });
}

/** Follows the quotas, and which threads spent something, until it's told to
 * stop. Not left to the views that read it: the nav panel's hover card is
 * mounted only while it's open, so it would miss a side thread's turn that ends
 * while it's closed, and show its cached figures on the next hover. */
export function followUsage(): () => void {
  return host.subscribe(
    "usage",
    {},
    {
      onState: ({ quotas }) => {
        queryClient.setQueryData(qk.quotas, quotas);
        void invalidateUsage(queryClient);
      },
      onEvents: (events) => {
        for (const event of events) {
          if (event.type !== "quota") continue;
          queryClient.setQueryData<AgentQuota[]>(qk.quotas, (quotas = []) =>
            withQuota(quotas, event.quota),
          );
        }
        if (events.some((event) => event.type === "spent")) {
          void invalidateUsage(queryClient);
        }
      },
      onError: console.error,
    },
  );
}

const ownerUsage = (threadId: string) =>
  queryOptions<OwnerUsage>({
    queryKey: qk.ownerUsage(threadId),
    queryFn: () => host.request("usage.of_thread", { threadId }),
  });

/** A thread's own spend, each of its sub-agents' and theirs added up; null
 * until read, or with no thread. */
export function useOwnerUsage(ownerId: string | null): OwnerUsage | null {
  const { data } = useQuery({
    ...ownerUsage(ownerId ?? ""),
    enabled: !!ownerId,
  });
  return data ?? null;
}

type SubAgentUsage = Record<string, UsageTotals>;

const combineSubAgentUsage = (
  queries: UseQueryResult<OwnerUsage>[],
): SubAgentUsage => Object.assign({}, ...queries.map((q) => q.data?.subAgents));

/** Each sub-agent's spend, by its thread id, over several owners. */
export function useSubAgentUsage(ownerIds: readonly string[]): SubAgentUsage {
  return useQueries({
    queries: ownerIds.map(ownerUsage),
    combine: combineSubAgentUsage,
  });
}

/** What the turns that ended in [from, to), in epoch seconds, spent. */
export function useUsageReport(
  from: number,
  to: number,
): { rows: SpendRow[]; isLoading: boolean; error: unknown } {
  const query = useQuery({
    queryKey: qk.usageReport(from, to),
    queryFn: async () => {
      const pages = await everyPage((cursor) =>
        host.request("usage.report", { from, to, cursor }),
      );
      return pages.flatMap(({ turns }) => turns);
    },
  });
  return {
    rows: query.data ?? NO_ROWS,
    isLoading: query.isLoading,
    error: query.error,
  };
}
