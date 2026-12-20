import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  OwnerUsage,
  QuotaSnapshot,
  SpendRow,
} from "@/lib/generated/chatEvents";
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
    queryFn: () => api.getQuotaSnapshots(),
  });
  useTauriEvent<QuotaSnapshot>("usage://quota", (snapshot) =>
    queryClient.setQueryData<QuotaSnapshot[]>(qk.quotaSnapshots, (prev) => [
      ...(prev ?? []).filter((s) => s.agentId !== snapshot.agentId),
      snapshot,
    ]),
  );
  return query.data ?? NO_SNAPSHOTS;
}

// Refetches what adds up more than one chat whenever a chat's totals change
// (`usage://changed`: a turn ended, a chat or sub-agent was cleared or
// deleted).
function useRefetchOnUsageChange() {
  const queryClient = useQueryClient();
  useTauriEvent<string>("usage://changed", () => {
    void queryClient.invalidateQueries({ queryKey: ["usage", "owner"] });
    void queryClient.invalidateQueries({ queryKey: ["usage", "report"] });
  });
}

// A chat's own spend, each of its sub-agents' and theirs added up
// (`db::owner_usage`); null until read, or with no chat.
export function useOwnerUsage(ownerId: string | null): OwnerUsage | null {
  useRefetchOnUsageChange();
  const query = useQuery({
    queryKey: qk.ownerUsage(ownerId ?? ""),
    queryFn: () => api.getOwnerUsage(ownerId ?? ""),
    enabled: !!ownerId,
  });
  return query.data ?? null;
}

// The turn totals in [from, to), Unix seconds (`db::usage_report`).
export function useUsageReport(
  from: number,
  to: number,
): { rows: SpendRow[]; isLoading: boolean; error: unknown } {
  useRefetchOnUsageChange();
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
