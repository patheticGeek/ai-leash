import type { ProtocolSide } from "@ai-leash/core/remote";

/** How the link to a computer is. */
export interface MobileConnection {
  // `pairing`: its user is being asked to accept this phone. `offline`: it
  // isn't trying by itself; the user has to connect again.
  phase: "connecting" | "pairing" | "connected" | "retrying" | "offline";
  /** The computer's name, or its address until it has said. */
  hostName: string;
  /** Why it's retrying or offline. */
  detail?: string;
  /** While connected: nobody on the way can read along. */
  isEncrypted?: boolean;
  /** Offline because this one's app is too old for the other's: the one to
   * update. */
  outdated?: ProtocolSide;
  /** Connected, but this one's app is older than the other's, and lacks some of
   * what that can do. */
  behind?: ProtocolSide;
}

/** One of the computers the phone is paired with. */
export interface MobileComputer {
  id: string;
  connection: MobileConnection;
  /** How many of its threads wait on the user. */
  waiting: number;
  /** Its prompts may take over the whole screen (the distraction killer). */
  isTakeoverOn: boolean;
  /** What its user lets this phone do there. Undefined until it has said. */
  access?: "read" | "read_write";
}

export function connectionLabel({ phase, outdated }: MobileConnection): string {
  switch (phase) {
    case "connected":
      return "Connected";
    case "connecting":
      return "Connecting…";
    case "pairing":
      return "Waiting…";
    case "retrying":
      return "Reconnecting…";
    case "offline":
      return outdated ? "Update needed" : "Offline";
  }
}
