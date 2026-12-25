import type { Preferences } from "@ai-leash/core/types";
import { useMutation } from "@tanstack/react-query";
import { qk } from "../../data/keys";
import { savePreferences } from "../../data/preferences";
import { queryClient } from "../../lib/queryClient";

/** Saves the browser tab's allow list, resolving to it as Rust kept it. Its
 * own write, not `useSetPreferences`, since a page can only be opened once
 * its site is on the list; same scope, so it still lands in order with every
 * other preference write. */
export function useSaveAllowedSites(): (sites: string[]) => Promise<string[]> {
  const { mutateAsync } = useMutation({
    mutationKey: ["preferences", "set"],
    scope: { id: "preferences" },
    mutationFn: (patch: Pick<Preferences, "browserAllowedSites">) =>
      savePreferences(patch),
    onSuccess: (saved) => {
      queryClient.setQueryData<Preferences>(qk.preferences, (old) =>
        old ? { ...old, ...saved } : old,
      );
    },
  });
  return async (sites) =>
    (await mutateAsync({ browserAllowedSites: sites })).browserAllowedSites ??
    sites;
}
