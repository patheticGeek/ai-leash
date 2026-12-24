/** Settings > Connectivity's data (`remote::RemoteStatus` in Rust). What the
 * phone and the desktop say to each other is `@ai-leash/core/remote`. */
export interface RemoteStatus extends SendToPhones {
  /** Paired devices may connect, and new ones ask to. */
  enabled: boolean;
  /** It's announced on the local network, while `enabled`. */
  discoverable: boolean;
  /** Empty: `defaultName`. */
  deviceName: string;
  /** The hostname, marked as such in a dev build. */
  defaultName: string;
  /** `ip:port`, while phones can connect. */
  lanAddress: string | null;
  tailscaleAddress: string | null;
  /** Why it isn't listening, or can't be found, though it's on. */
  error: string | null;
  /** Oldest first. */
  requests: PairRequest[];
  phones: PairedPhone[];
}

/** What phones are told besides how the threads are, each on by default. The
 * desktop doesn't send what's off. */
export interface SendToPhones {
  sendFinished: boolean;
  sendFailed: boolean;
  sendUsageLimit: boolean;
  /** Permission requests and questions. */
  sendPrompts: boolean;
}

/** A new phone waiting for the user to allow or deny it. */
export interface PairRequest {
  id: string;
  /** What it calls itself. */
  name: string;
  /** Its IP address. */
  address: string;
}

export interface PairedPhone {
  id: string;
  name: string;
  isConnected: boolean;
  /** Both epoch seconds. */
  pairedAt: number;
  lastSeenAt: number;
  /** What it may do here. `notify_and_answer`: see the list, be notified and
   * answer prompts. `full`: everything, but for what takes `terminalAccess`. */
  access: "notify_and_answer" | "full";
  /** Also terminals, `!command`, and adding or editing Actions. Only ever with
   * `full`. */
  terminalAccess: boolean;
}
