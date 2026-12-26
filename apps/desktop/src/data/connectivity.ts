import type { Connectivity } from "@ai-leash/core/types";
import { queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import { host } from "../lib/host";
import { queryClient } from "../lib/queryClient";
import { qk } from "./keys";

// Settings > Connectivity: whether phones can connect, and which do. The host
// says when any of it changes (a phone asked, paired, connected, left).
const CONNECTIVITY = queryOptions<Connectivity>({
  queryKey: qk.connectivity,
  queryFn: skipToken,
  gcTime: Number.POSITIVE_INFINITY,
});

export function useConnectivity(): Connectivity | undefined {
  return useQuery(CONNECTIVITY).data;
}

/** Follows it until it's told to stop. This computer's addresses are as they
 * were at the start of that, or at the last change of the rest. */
export function followConnectivity(): () => void {
  const set = (connectivity: Connectivity) =>
    queryClient.setQueryData(qk.connectivity, connectivity);
  return host.subscribe(
    "connectivity",
    {},
    {
      onState: set,
      onEvents: (events) => {
        for (const event of events) set(event.connectivity);
      },
      onError: console.error,
    },
  );
}
