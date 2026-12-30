import type { CheckoutRef, TerminalEntry } from "@ai-leash/core/types";
import { host } from "../lib/host";
import { followed, useFollowed } from "./followed";
import { qk } from "./keys";

// The user's shells in a checkout, whoever opened them, as the host tells of
// them.
const TERMINALS = followed<CheckoutRef, TerminalEntry[]>({
  key: qk.terminals,
  follow: (checkout, set, fail) =>
    host.subscribe(
      "terminals",
      { checkout },
      {
        onState: ({ terminals }) => set(terminals),
        onEvents: (events) => {
          for (const event of events) {
            if (event.type === "changed") set(event.terminals);
          }
        },
        onError: fail,
      },
    ),
});

const NONE: TerminalEntry[] = [];

/** A checkout's shells, undefined until the host has told. `null`: none are
 * wanted. */
export function useToldTerminals(
  checkout: CheckoutRef | null,
): TerminalEntry[] | undefined {
  const [told] = useFollowed(TERMINALS, checkout ? [checkout] : []);
  return told?.value;
}

/** The tab a shell that has none here opens in. */
export const shellTab = (shell: TerminalEntry) => ({
  id: shell.terminalId,
  label: `Terminal ${shell.number ?? ""}`.trim(),
  title: shell.title,
  userTitle: shell.name,
});

/** A checkout's shells. `null`: none are wanted. */
export function useCheckoutTerminals(
  checkout: CheckoutRef | null,
): TerminalEntry[] {
  return useToldTerminals(checkout) ?? NONE;
}
