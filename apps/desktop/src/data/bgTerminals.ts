import type { BackgroundTerminal } from "@ai-leash/core/types";
import { host } from "../lib/host";
import { followed, useFollowed } from "./followed";
import { qk } from "./keys";

// The background terminals agents started in a thread (its sub-agents' too),
// latest first, as the host tells of them.
const BG_TERMINALS = followed<string, BackgroundTerminal[]>({
  key: qk.bgTerminals,
  follow: (threadId, set, fail) =>
    host.subscribe(
      "background_terminals",
      { threadId },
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

const NONE: BackgroundTerminal[] = [];

/** A thread's background terminals, undefined until the host has told. */
export function useToldBgTerminals(
  ownerId: string | null,
): BackgroundTerminal[] | undefined {
  const owners = ownerId === null ? [] : [ownerId];
  const [told] = useFollowed(BG_TERMINALS, owners);
  return told?.value;
}

// The running banner above the composer and each terminal's output tab read
// this.
export function useBgTerminals(ownerId: string | null): BackgroundTerminal[] {
  return useToldBgTerminals(ownerId) ?? NONE;
}

// What the UI calls a background terminal: the short title the agent gave
// it, else its command.
export function bgTerminalName(t: BackgroundTerminal): string {
  return t.title ?? t.command;
}

export async function stopBgTerminal(terminalId: string): Promise<void> {
  await host.request("terminals.stop", { terminalId });
}
