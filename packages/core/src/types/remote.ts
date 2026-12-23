/** Settings > Connectivity's data (`remote::RemoteStatus` in Rust). What the
 * phone and the desktop say to each other is `@ai-leash/core/remote`. */
export interface RemoteStatus {
  enabled: boolean;
  /** Empty: the hostname. */
  deviceName: string;
  hostname: string;
  /** `ip:port`, while phones can connect. */
  lanAddress: string | null;
  tailscaleAddress: string | null;
  /** Why it isn't listening, or can't be found, though it's on. */
  error: string | null;
  /** While a phone can be paired. */
  pairingCode: string | null;
  /** The last code stopped working after too many wrong ones. */
  isPairingBlocked: boolean;
  phones: PairedPhone[];
}

export interface PairedPhone {
  id: string;
  name: string;
  isConnected: boolean;
  /** Epoch seconds. */
  lastSeenAt: number;
}
