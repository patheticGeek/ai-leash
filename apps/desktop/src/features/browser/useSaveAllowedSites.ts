import { useMutation } from "@tanstack/react-query";
import { qk } from "../../data/keys";
import { queryClient } from "../../lib/queryClient";
import { api } from "../../lib/tauriApi";

/** Saves the browser tab's allow list, resolving to it as Rust kept it. Its
 * own write, not `useSetPreferences`, since a page can only be opened once
 * its site is on the list; same scope, so it still lands in order with every
 * other preference write. */
export function useSaveAllowedSites(): (sites: string[]) => Promise<string[]> {
  const { mutateAsync } = useMutation({
    mutationKey: ["preferences", "set"],
    scope: { id: "preferences" },
    mutationFn: (browserAllowedSites: string[]) =>
      api.setPreferences({ browserAllowedSites }),
    onSuccess: (next) => {
      queryClient.setQueryData(qk.preferences, next);
    },
  });
  return async (sites) => (await mutateAsync(sites)).browserAllowedSites;
}
