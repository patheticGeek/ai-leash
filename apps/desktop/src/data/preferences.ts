import { createInOrder } from "@ai-leash/core/host";
import type {
  DevicePreferences,
  HostPreferences,
  Preferences,
  PreferencesPatch,
} from "@ai-leash/core/types";
import { splitPreferences, withPreferences } from "@ai-leash/core/workspace";
import { queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import { host } from "../lib/host";
import { queryClient } from "../lib/queryClient";
import { qk } from "./keys";

// The computer's preferences and this window's, as one: only what's here knows
// which is which. The host tells both whenever they change (`bootPreferences`).

const PREFERENCES = queryOptions<Preferences>({
  queryKey: qk.preferences,
  queryFn: skipToken,
  gcTime: Number.POSITIVE_INFINITY,
});

const told: { host?: HostPreferences; device?: DevicePreferences } = {};
/** What this window changed and the host has yet to tell, the oldest first. */
let unsaved: readonly PreferencesPatch[] = [];

function show() {
  if (!told.host || !told.device) return;
  const known: Preferences = { ...told.host, ...told.device };
  queryClient.setQueryData(
    qk.preferences,
    unsaved.reduce(withPreferences, known),
  );
}

function usePreferencesSelect<T>(select: (preferences: Preferences) => T): T {
  // Boxed, so a preference that's left out (an optional one, false or unset)
  // isn't taken for preferences that were never loaded.
  const { data } = useQuery({
    ...PREFERENCES,
    select: (preferences) => ({ value: select(preferences) }),
  });
  if (data === undefined) {
    throw new Error("preferences were read before bootPreferences() ran");
  }
  return data.value;
}

/** One preference, re-rendering only when that field changes. */
export function usePreference<K extends keyof Preferences>(
  key: K,
): Preferences[K] {
  return usePreferencesSelect((p) => p[key]);
}

/** Several preferences at once, for a view that takes them as one object;
 * the object only changes when one of them does. */
export function usePreferences<K extends keyof Preferences>(
  ...keys: K[]
): Pick<Preferences, K> {
  return usePreferencesSelect(
    (p) =>
      Object.fromEntries(keys.map((key) => [key, p[key]])) as Pick<
        Preferences,
        K
      >,
  );
}

const isIn = (part: object) => Object.keys(part).length > 0;

async function write(patch: PreferencesPatch): Promise<void> {
  const { host: ofHost, device } = splitPreferences(patch);
  if (isIn(ofHost)) await host.request("preferences.update", ofHost);
  if (isIn(device)) {
    await host.request("device_preferences.update", { changes: device });
  }
}

const inOrder = createInOrder();

/** For a value the host may refuse: rejects with why, and nothing changes until
 * it's saved. It can be read here then, as the host keeps it. */
export const savePreferences = (patch: PreferencesPatch): Promise<void> =>
  inOrder(() => write(patch));

/** There at once, for a controlled input keeps its cursor only then. What the
 * host makes of it follows once the last write is saved. */
export function setPreferences(patch: PreferencesPatch): void {
  const change = { ...patch };
  unsaved = [...unsaved, change];
  show();
  savePreferences(change)
    .catch(console.error)
    .finally(() => {
      unsaved = unsaved.filter((other) => other !== change);
      show();
    });
}

/** For code outside React (xterm setup). Only valid after `bootPreferences`. */
export function getPreferences(): Preferences {
  const preferences = queryClient.getQueryData(PREFERENCES.queryKey);
  if (!preferences) {
    throw new Error("preferences were read before bootPreferences() ran");
  }
  return preferences;
}

/** Calls `listener` with the new and previous value on every change. */
export function subscribePreferences(
  listener: (next: Preferences, prev: Preferences) => void,
): () => void {
  let prev = getPreferences();
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.query.queryKey[0] !== qk.preferences[0]) return;
    const next = event.query.state.data as Preferences | undefined;
    if (!next || next === prev) return;
    const before = prev;
    prev = next;
    listener(next, before);
  });
}

/** Follows both for as long as the page is there. Awaited before the first
 * render (`main.tsx`), so fonts and toggles are right from the first paint. */
export async function bootPreferences(): Promise<void> {
  const ofHost = new Promise<void>((resolve, reject) => {
    const set = (preferences: HostPreferences) => {
      told.host = preferences;
      show();
    };
    host.subscribe(
      "preferences",
      {},
      {
        onState: (preferences) => {
          set(preferences);
          resolve();
        },
        onEvents: (events) => {
          for (const event of events) {
            if (event.type === "changed") set(event.preferences);
          }
        },
        onError: (error) => {
          console.error(error);
          reject(error);
        },
      },
    );
  });
  const ofDevice = new Promise<void>((resolve, reject) => {
    const set = (preferences: DevicePreferences) => {
      told.device = preferences;
      show();
    };
    host.subscribe(
      "device_preferences",
      {},
      {
        onState: (preferences) => {
          set(preferences);
          resolve();
        },
        onEvents: (events) => {
          for (const event of events) set(event.preferences);
        },
        onError: (error) => {
          console.error(error);
          reject(error);
        },
      },
    );
  });
  await Promise.all([ofHost, ofDevice]);
}
