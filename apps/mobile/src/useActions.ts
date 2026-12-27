import { ACTIONS, useTopic } from "@ai-leash/client/topics";
import { supports } from "@ai-leash/core/remote";
import type { Action } from "@ai-leash/core/types";
import { runState } from "@ai-leash/core/workspace";
import { useToast } from "@ai-leash/ui/primitives";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";
import { useCheckoutRef } from "./useCheckout";
import { type CheckoutOf, isStillAt, whereIsIt } from "./useScreen";

/** A checkout's Actions, followed while `isOn`, and what's done to them. */
export function useActions(
  { host, topics }: ComputerHost,
  current: ComputerLink,
  of: CheckoutOf,
  isOn: boolean,
) {
  const checkout = useCheckoutRef(of);
  const canFollow = isOn && supports(current, "actions");
  const { value, error, retry } = useTopic(
    topics,
    ACTIONS,
    canFollow ? checkout : null,
  );
  const showToast = useToast();
  const fail = (e: unknown) => showToast({ type: "error", body: explain(e) });
  return {
    actions: value,
    error: error?.message ?? null,
    retry,
    /** Runs it, or stops it while it runs. `onRun`: it started, and the user
     * is still where they asked for it. */
    toggle(action: Action, onRun: () => void) {
      const params = { checkout, actionId: action.id };
      if (runState(action).isRunning) {
        host.request("actions.stop", params).catch(fail);
        return;
      }
      const place = whereIsIt();
      host.request("actions.run", params).then(() => {
        if (isStillAt(place)) onRun();
      }, fail);
    },
    /** Adds one (`id` null) or changes it. */
    save(id: string | null, name: string, command: string): Promise<void> {
      const saved =
        id === null
          ? host.request("actions.create", { checkout, name, command })
          : host.request("actions.update", {
              checkout,
              actionId: id,
              name,
              command,
            });
      return saved.then(
        () => {},
        (e) => {
          throw new Error(explain(e));
        },
      );
    },
    remove(action: Action) {
      host
        .request("actions.delete", { checkout, actionId: action.id })
        .catch(fail);
    },
  };
}
