import type { Checkout } from "@ai-leash/core/types";
import { useEffect } from "react";
import type { ShownCheckout } from "../data/checkouts";
import { qk } from "../data/keys";
import { listenToThreads } from "../data/threads";
import { host } from "../lib/host";
import { queryClient } from "../lib/queryClient";
import { useAppStore } from "./index";

// How long a burst of changes waits before what git says is read again, and the
// most often it is (a build writing files keeps the watcher busy).
const REFRESH_DELAY_MS = 500;

/** Follows a checkout until it's told to stop, and has what was read of it
 * (its folders, open files, changes and diff) read again as that changes. */
export function followCheckout({ ref, path }: ShownCheckout): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const gitChanged = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      void queryClient.invalidateQueries({ queryKey: qk.git(path) });
    }, REFRESH_DELAY_MS);
  };
  const filesChanged = (folders: string[] | undefined) => {
    void useAppStore.getState().reloadChangedFiles(path, folders);
    void queryClient.invalidateQueries({
      queryKey: qk.folders(path),
      predicate: ({ queryKey }) =>
        !folders || folders.includes(queryKey[2] as string),
    });
  };
  const set = (checkout: Checkout) =>
    queryClient.setQueryData(qk.checkout(path), checkout);

  const stopCheckout = host.subscribe("checkout", ref, {
    onState: (checkout) => {
      set(checkout);
      // Nobody told of what happened before.
      filesChanged(undefined);
      void queryClient.invalidateQueries({ queryKey: qk.git(path) });
    },
    onEvents: (events) => {
      for (const event of events) {
        if (event.type === "files") filesChanged(event.folders);
        else if (event.type === "git") set(event.checkout);
        else continue;
        gitChanged();
      }
    },
    onError: console.error,
  });
  // Whatever its agent did is there by then, even where nothing is watched.
  const stopThreads = listenToThreads({
    onChanged: ({ runningSince }, before) => {
      const hasEnded =
        before?.runningSince !== undefined && runningSince === undefined;
      if (hasEnded) gitChanged();
    },
  });
  return () => {
    clearTimeout(timer);
    stopCheckout();
    stopThreads();
  };
}

/** Follows the checkout on screen. */
export function useFollowedCheckout(checkout: ShownCheckout | null): void {
  const key = JSON.stringify(checkout);
  useEffect(() => {
    const shown: ShownCheckout | null = JSON.parse(key);
    return shown ? followCheckout(shown) : undefined;
  }, [key]);
}
