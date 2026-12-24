import type { OwnerUsage, QuotaSnapshot, SpendRow } from "@ai-leash/core/types";
import { withQuotaSnapshot } from "@ai-leash/core/workspace";
import {
  type QueryClient,
  type UseQueryResult,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { host } from "../lib/hostApi";
import { api } from "../lib/tauriApi";
import { useTauriEvent } from "../lib/useTauriEvent";
import { qk } from "./keys";

const NO_SNAPSHOTS: QuotaSnapshot[] = [];
const NO_ROWS: SpendRow[] = [];

// Each agent's last account-quota snapshot (`acp/quota.rs`): read once, then
// each `usage://quota` replaces its agent's. Kept on disk, so it's there
// after a restart before any session runs.
export function useQuotaSnapshots(): QuotaSnapshot[] {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: qk.quotaSnapshots,
    queryFn: () => host.usage.listQuotas(),
  });
  useTauriEvent<QuotaSnapshot>("usage://quota", (snapshot) =>
    queryClient.setQueryData<QuotaSnapshot[]>(qk.quotaSnapshots, (prev) =>
      withQuotaSnapshot(prev ?? [], snapshot),
    ),
  );
  return query.data ?? NO_SNAPSHOTS;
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

// Always on (`GlobalSubscriptions`): a thread's usage changed
// (`usage://changed`: a turn of it, a side thread or a sub-agent ended; it was
// cleared or deleted). Not left to the views that read it: the nav panel's
// hover card is mounted only while it's open, so a side thread's turn ending
// while it was closed went unheard, and the card showed its cached figures
// on the next hover.
export function useUsageListener() {
  const queryClient = useQueryClient();
  useTauriEvent<string>("usage://changed", () => {
    void invalidateUsage(queryClient);
  });
}

// A thread's own spend, each of its sub-agents' and theirs added up
// (`db::owner_usage`); null until read, or with no thread.
export function useOwnerUsage(ownerId: string | null): OwnerUsage | null {
  const query = useQuery({
    queryKey: qk.ownerUsage(ownerId ?? ""),
    queryFn: () => api.getOwnerUsage(ownerId ?? ""),
    enabled: !!ownerId,
  });
  return query.data ?? null;
}

const combineSubAgentUsage = (
  queries: UseQueryResult<OwnerUsage>[],
): OwnerUsage["subAgents"] =>
  Object.assign({}, ...queries.map((q) => q.data?.subAgents));

// Each sub-agent's spend, by its thread id, over several owners.
export function useSubAgentUsage(
  ownerIds: readonly string[],
): OwnerUsage["subAgents"] {
  return useQueries({
    queries: ownerIds.map((id) => ({
      queryKey: qk.ownerUsage(id),
      queryFn: () => api.getOwnerUsage(id),
    })),
    combine: combineSubAgentUsage,
  });
}

// The turn totals in [from, to), Unix seconds (`db::usage_report`).
export function useUsageReport(
  from: number,
  to: number,
): { rows: SpendRow[]; isLoading: boolean; error: unknown } {
  const query = useQuery({
    queryKey: qk.usageReport(from, to),
    queryFn: () => api.getUsageReport(from, to),
  });
  return {
    rows: query.data ?? NO_ROWS,
    isLoading: query.isLoading,
    error: query.error,
  };
}
