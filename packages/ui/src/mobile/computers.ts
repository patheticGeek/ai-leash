/** How the link to a computer is. */
export interface MobileConnection {
  // `pairing`: its user is being asked to accept this phone. `offline`: it
  // isn't trying by itself; the user has to connect again.
  phase: "connecting" | "pairing" | "connected" | "retrying" | "offline";
  /** The computer's name, or its address until it has said. */
  hostName: string;
  /** Why it's retrying or offline. */
  detail?: string;
}

/** One of the computers the phone is paired with. */
export interface MobileComputer {
  id: string;
  connection: MobileConnection;
  /** How many of its threads wait on the user. */
  waiting: number;
  /** Its prompts may take over the whole screen (the distraction killer). */
  isTakeoverOn: boolean;
}

export function connectionLabel({ phase }: MobileConnection): string {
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
      return "Offline";
  }
}
