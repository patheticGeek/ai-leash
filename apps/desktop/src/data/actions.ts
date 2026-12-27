import type { Action, CheckoutRef } from "@ai-leash/core/types";
import { host } from "../lib/host";
import type { ShownCheckout } from "./checkouts";
import { followed, useFollowed } from "./followed";
import { qk } from "./keys";

// A checkout's Actions, as the host tells of them. Threads often share a
// checkout, and then these.
const ACTIONS = followed<ShownCheckout, Action[]>({
  key: ({ path }) => qk.actions(path),
  follow: ({ ref }, set, fail) =>
    host.subscribe("actions", ref, {
      onState: ({ actions }) => set(actions),
      onEvents: (events) => {
        for (const event of events) {
          if (event.type === "changed") set(event.actions);
        }
      },
      onError: fail,
    }),
});

const NONE: Action[] = [];

/** With how that stands, for the Actions tab's loading and error states. */
export function useActionsOf(checkout: ShownCheckout | null) {
  const checkouts = checkout ? [checkout] : [];
  const [told] = useFollowed(ACTIONS, checkouts);
  return {
    actions: told?.value ?? NONE,
    isLoading: told !== undefined && !told.value && !told.error,
    error: told?.error,
    refetch: () => checkouts.forEach(ACTIONS.retry),
  };
}

/** Adds an Action, or changes the one that has this id. */
export async function saveAction(
  checkout: CheckoutRef,
  actionId: string | null,
  name: string,
  command: string,
): Promise<void> {
  if (actionId === null) {
    await host.request("actions.create", { checkout, name, command });
  } else {
    const params = { checkout, actionId, name, command };
    await host.request("actions.update", params);
  }
}

export async function deleteAction(
  checkout: CheckoutRef,
  actionId: string,
): Promise<void> {
  await host.request("actions.delete", { checkout, actionId });
}

export async function runAction(
  checkout: CheckoutRef,
  actionId: string,
): Promise<void> {
  await host.request("actions.run", { checkout, actionId });
}

export async function stopAction(
  checkout: CheckoutRef,
  actionId: string,
): Promise<void> {
  await host.request("actions.stop", { checkout, actionId });
}
