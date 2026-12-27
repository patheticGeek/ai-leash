import { followTerminal } from "@ai-leash/client/terminals";
import type { TerminalInfo } from "@ai-leash/core/types";
import { useToast } from "@ai-leash/ui/primitives";
import { useEffect, useState } from "react";
import { removeShell } from "./devicePreferences";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";

/** How each of these shells is, as far as the computer has said: it says
 * nothing of one it doesn't have. Following one brings what it says too, which
 * is never taken in here: so one that says a lot isn't followed for long, and
 * stays as it was last told of. */
export function useShellInfos(
  { host }: ComputerHost,
  ids: string[],
): Partial<Record<string, TerminalInfo>> {
  const [infos, setInfos] = useState<Partial<Record<string, TerminalInfo>>>({});
  const followed = ids.join(" ");
  useEffect(() => {
    const stops = followed
      .split(" ")
      .filter(Boolean)
      .map((id) =>
        followTerminal(host, id, {
          write: () => {},
          isFlowControlled: true,
          onInfo: (info) => setInfos((all) => ({ ...all, [id]: info })),
        }),
      );
    return () => {
      for (const stop of stops) stop();
    };
  }, [host, followed]);
  return infos;
}

/** Ends a shell and forgets it, as closing the desktop's tab does. Resolves
 * with whether it did. */
export function useCloseShell({ host }: ComputerHost, computerId: string) {
  const showToast = useToast();
  return (terminalId: string): Promise<boolean> =>
    host.request("terminals.close", { terminalId }).then(
      () => {
        removeShell(computerId, terminalId);
        return true;
      },
      (e) => {
        showToast({ type: "error", body: explain(e) });
        return false;
      },
    );
}
