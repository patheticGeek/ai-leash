import type { HostPreferences, Preferences } from "@ai-leash/core/types";
import { splitPreferences } from "@ai-leash/core/workspace";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { host } from "../lib/hostApi";
import { queryClient } from "../lib/queryClient";
import { api } from "../lib/tauriApi";
import { useTauriEvent } from "../lib/useTauriEvent";
import { qk } from "./keys";

const SET_MUTATION_KEY = ["preferences", "set"] as const;

// The host's preferences and this device's, as one: only `savePreferences` has to
// know which is which.
async function loadPreferences(): Promise<Preferences> {
  const [ofHost, ofDevice] = await Promise.all([
    host.preferences.get(),
    api.getDevicePreferences(),
  ]);
  return { ...ofHost, ...ofDevice };
}

/** Each where it belongs. Resolves with what's stored there then. */
export async function savePreferences(
  patch: Partial<Preferences>,
): Promise<Partial<Preferences>> {
  const { host: ofHost, device } = splitPreferences(patch);
  const isIn = (part: object) => Object.keys(part).length > 0;
  const saved = await Promise.all([
    isIn(ofHost) ? host.preferences.set(ofHost) : {},
    isIn(device) ? api.setDevicePreferences(device) : {},
  ]);
  return { ...saved[0], ...saved[1] };
}

const merge = (patch: Partial<Preferences>) =>
  queryClient.setQueryData<Preferences>(qk.preferences, (old) =>
    old ? { ...old, ...patch } : old,
  );

// Seeded by `bootPreferences` before the first render, and kept current by this
// window's own writes and `usePreferencesListener`, so it never goes stale or
// gets collected.
function usePreferencesSelect<T>(select: (preferences: Preferences) => T): T {
  const { data } = useQuery({
    queryKey: qk.preferences,
    queryFn: loadPreferences,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    select,
  });
  if (data === undefined) {
    throw new Error("preferences were read before bootPreferences() ran");
  }
  return data;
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

const setMutation = {
  mutationKey: SET_MUTATION_KEY,
  // One at a time, so a burst of keystrokes lands in order.
  scope: { id: "preferences" },
  mutationFn: savePreferences,
  onSuccess: (next: Partial<Preferences>) => {
    // Only this write is still pending: no newer optimistic value to clobber.
    if (queryClient.isMutating({ mutationKey: SET_MUTATION_KEY }) <= 1) {
      merge(next);
    }
  },
};

/**
 * Returns a stable `set(patch)`. The cache updates immediately, and the clamped
 * value Rust returns replaces the guess once the last write finishes.
 */
export function useSetPreferences(): (patch: Partial<Preferences>) => void {
  const { mutate } = useMutation({
    ...setMutation,
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: qk.preferences });
    },
  });
  // Optimistic update runs synchronously here rather than in `onMutate`
  // (which runs a tick later): a controlled text input fed by an async cache
  // write loses its cursor position.
  return useCallback(
    (patch: Partial<Preferences>) => {
      merge(patch);
      mutate(patch);
    },
    [mutate],
  );
}

/** For a field that shows Rust's message about a value it refuses: rejects with
 * it, and nothing changes until the value is saved. */
export function useSavePreferences(): (
  patch: Partial<Preferences>,
) => Promise<void> {
  const { mutateAsync } = useMutation(setMutation);
  return async (patch) => {
    await mutateAsync(patch);
  };
}

/** For code outside React (xterm setup). Only valid after `bootPreferences`. */
export function getPreferences(): Preferences {
  const preferences = queryClient.getQueryData<Preferences>(qk.preferences);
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

/**
 * Loads preferences from Rust into the query cache. Awaited before the first
 * render (`main.tsx`) so fonts and toggles are right from the first paint.
 */
export async function bootPreferences(): Promise<void> {
  queryClient.setQueryData(qk.preferences, await loadPreferences());
}

/** A phone can change the host's too. Of what this window is still saving, its
 * own value stays. */
export function takeHostPreferences(changed: HostPreferences) {
  const writes = queryClient
    .getMutationCache()
    .findAll({ mutationKey: SET_MUTATION_KEY, status: "pending" })
    .map((write) => write.state.variables as Partial<Preferences>);
  merge(Object.assign({ ...changed }, ...writes));
}

/** Mounted once, in `GlobalSubscriptions`. */
export function usePreferencesListener() {
  useTauriEvent("preferences://changed", takeHostPreferences);
}
