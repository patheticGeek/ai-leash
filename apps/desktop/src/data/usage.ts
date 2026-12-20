import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QuotaSnapshot, SpendRow } from "@/lib/generated/chatEvents";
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
