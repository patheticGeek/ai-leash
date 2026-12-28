import type { TerminalEntry } from "@ai-leash/core/types";
import { host } from "../lib/host";
import { saveTerminalName } from "../lib/terminalSessions";
import { useAppStore } from "./index";
import { allTabs } from "./panelSlice";

/** Keeps terminal tabs as the host's shells are: one whose shell was ended
 * from elsewhere (a phone) closes, and one named or numbered there takes that,
 * whether its terminal was shown or not. Returns a function that stops. */
export function followTerminals(): () => void {
  let known = new Map<string, TerminalEntry>();
  const told = (terminals: TerminalEntry[]) => {
    const before = known;
    known = new Map(terminals.map((t) => [t.terminalId, t]));
    const store = useAppStore.getState;
    for (const id of before.keys()) {
      if (!known.has(id)) store().closeTerminalTab(id);
    }
    for (const [id, { name, number }] of known) {
      const was = before.get(id);
      if (was && was.name === name && was.number === number) continue;
      const tab = allTabs(store()).find((t) => t.id === id);
      if (!tab) continue;
      // Named in this window before names were the host's.
      if (!was && !name && tab.userTitle) {
        saveTerminalName(id, tab.userTitle);
      }
      store().syncTerminalTab(id, {
        ...(number !== undefined && { label: `Terminal ${number}` }),
        ...((name !== undefined || was?.name !== undefined) && {
          userTitle: name,
        }),
      });
    }
  };
  return host.subscribe(
    "terminals",
    {},
    {
      onState: ({ terminals }) => told(terminals),
      onEvents: (events) => {
        for (const event of events) {
          if (event.type === "changed") told(event.terminals);
        }
      },
      onError: console.error,
    },
  );
}
