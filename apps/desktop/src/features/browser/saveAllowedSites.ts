import { getPreferences, savePreferences } from "../../data/preferences";

/** Saves the browser tab's allow list, resolving to it as the host kept it: a
 * page can only be opened once its site is on the list. */
export async function saveAllowedSites(sites: string[]): Promise<string[]> {
  await savePreferences({ browserAllowedSites: sites });
  return getPreferences().browserAllowedSites;
}
