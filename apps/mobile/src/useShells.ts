import { TERMINALS, useTopic } from "@ai-leash/client/topics";
import { supports } from "@ai-leash/core/remote";
import { useToast } from "@ai-leash/ui/primitives";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";
import { newId } from "./newId";
import { useCheckoutRef } from "./useCheckout";
import type { CheckoutOf } from "./useScreen";

// The user's shells are the computer's: every device lists a checkout's, and
// opens any of them.

/** This phone, to the computer: a shell has the size of whoever used it
 * last. */
export const VIEWER = newId();

/** Those made on this phone that the computer hasn't listed yet. */
const unlisted = new Set<string>();

/** One more, which starts once it's shown. Its id. */
export function newShellId(): string {
  const id = newId();
  unlisted.add(id);
  return id;
}

export const isUnlisted = (terminalId: string) => unlisted.has(terminalId);

export const wasListed = (terminalId: string) => {
  unlisted.delete(terminalId);
};

/** A checkout's shells, whoever opened them, while `isOn` and the computer can
 * list them. */
export function useCheckoutShells(
  { topics }: ComputerHost,
  current: ComputerLink,
  of: CheckoutOf,
  isOn: boolean,
) {
  const checkout = useCheckoutRef(of);
  const canList = isOn && supports(current, "terminals");
  return useTopic(topics, TERMINALS, canList ? { checkout } : null);
}

/** Ends a shell, on every device, as closing the desktop's tab does. Resolves
 * with whether it did. */
export function useCloseShell({ host }: ComputerHost) {
  const showToast = useToast();
  return (terminalId: string): Promise<boolean> =>
    host.request("terminals.close", { terminalId }).then(
      () => true,
      (e) => {
        showToast({ type: "error", body: explain(e) });
        return false;
      },
    );
}
