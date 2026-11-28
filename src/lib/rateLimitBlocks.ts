import { useQuery, useQueryClient } from "@tanstack/react-query";
import { qk } from "../data/keys";
import { api } from "./tauriApi";
import { useTauriEvent } from "./useTauriEvent";

// When `conversationId` is stopped on a usage limit of its own, the limit's
// reset time (epoch ms), else null: the board card's and sidebar row's
// "blocked on a limit" mark. One query for every conversation, refetched on
// `rate_limit://blocked` (`useRateLimitBlocksListener`).
export function useRateLimitBlock(
  conversationId: string | null,
): number | null {
  const { data } = useQuery({
    queryKey: qk.rateLimitBlocks,
    queryFn: api.listRateLimitBlocks,
    staleTime: Infinity,
  });
  if (!conversationId) return null;
  return data?.[conversationId] ?? null;
}

// Mounted once (`App.tsx`), like `useGeneratingListener`.
export function useRateLimitBlocksListener() {
  const queryClient = useQueryClient();
  useTauriEvent("rate_limit://blocked", () => {
    queryClient.invalidateQueries({ queryKey: qk.rateLimitBlocks });
  });
}
