/** Settings > Connectivity's data (`remote::RemoteStatus` in Rust). What the
 * phone and the desktop say to each other is `@ai-leash/core/remote`. */
export interface RemoteStatus {
  /** Paired devices may connect, and new ones ask to. */
  enabled: boolean;
  /** It's announced on the local network, while `enabled`. */
  discoverable: boolean;
  /** Empty: the hostname. */
  deviceName: string;
  hostname: string;
  /** `ip:port`, while phones can connect. */
  lanAddress: string | null;
  tailscaleAddress: string | null;
  /** Why it isn't listening, or can't be found, though it's on. */
  error: string | null;
  /** Oldest first. */
  requests: PairRequest[];
  phones: PairedPhone[];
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
}
