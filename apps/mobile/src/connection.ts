import { olderApp } from "@ai-leash/core/remote";
import type { MobileConnection } from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import type { ComputerLink, HostLink } from "./link/hostLink";

const PHASE = {
  off: "offline",
  connecting: "connecting",
  pairing: "pairing",
  connected: "connected",
  retrying: "retrying",
  refused: "offline",
} as const;

export function connectionOf(computer: ComputerLink): MobileConnection {
  return {
    phase: PHASE[computer.phase],
    hostName: computer.name,
    detail: computer.detail ?? undefined,
    isEncrypted: computer.isEncrypted,
    outdated: computer.outdated ?? undefined,
    // The demo is as new as the app it's in.
    behind:
      (computer.phase === "connected" &&
        !computer.isDemo &&
        olderApp(computer.protocols)) ||
      undefined,
  };
}

/** For a connection that isn't trying by itself any more. */
export const connectAgain = (link: HostLink, computer: ComputerLink) =>
  computer.isDemo ? link.connectDemo() : link.connect(computer.address);

/** Sends the user's answer, and says so when that didn't work. */
export function useSendAnswer(link: HostLink, computer: ComputerLink | null) {
  const showToast = useToast();
  return (message: Parameters<HostLink["send"]>[1]) => {
    if (!computer) return;
    link.send(computer.id, message).catch(() => {
      showToast({
        type: "error",
        body: `Not connected to ${computer.name}, so your answer wasn't sent.`,
      });
    });
  };
}
