import type {
  ClientMessage,
  RemoteHost,
  RemoteState,
} from "@ai-leash/core/remote";
import type { FoundComputer, MobileAccess } from "@ai-leash/ui/mobile";

/** The connection and what the computer last said (`Link.state` in Kotlin). */
export interface LinkState extends RemoteState {
  // `pairing`: the user just picked this computer, whose user may have to
  // accept; `host` is there once it answered. `refused`: that failed, or the
  // computer said no, so it isn't trying again.
  phase:
    | "off"
    | "pairing"
    | "connecting"
    | "connected"
    | "retrying"
    | "refused";
  /** Why it's retrying, or was refused. */
  detail: string | null;
  /** Epoch ms, while `retrying`. */
  retryAt: number | null;
  /** Whether there's a computer (or the demo) to connect to. */
  hasTarget: boolean;
  isDemo: boolean;
  address: string | null;
  host: RemoteHost | null;
  /** The computers on the network, between start and stopDiscovery. */
  found: FoundComputer[];
  isTakeoverOn: boolean;
  access: MobileAccess;
}

export type DemoEvent =
  | "permission"
  | "question"
  | "finished"
  | "failed"
  | "usage_limit"
  | "drop";

/** The phone's link to the computer, as the screens use it. On the phone the
 * `host-link` plugin's (`nativeLink`), in a browser the demo's only. */
export interface HostLink {
  /** Null until it's known. */
  getState: () => LinkState | null;
  subscribe: (listener: () => void) => () => void;

  /** Asks to pair if the computer doesn't know this phone. */
  connect: (address: string) => Promise<void>;
  connectDemo: () => Promise<void>;
  disconnect: () => Promise<void>;
  retryNow: () => Promise<void>;
  startDiscovery: () => Promise<void>;
  stopDiscovery: () => Promise<void>;
  /** Rejects when it isn't connected. */
  send: (message: ClientMessage) => Promise<void>;

  setTakeover: (isOn: boolean) => Promise<void>;
  /** Asks for the permissions Android asks about in a dialog. */
  requestAccess: () => Promise<void>;
  openSystemSetting: (key: keyof MobileAccess) => Promise<void>;
  openTakeover: () => Promise<void>;
  closeTakeover: () => Promise<void>;

  runDemoEvent: (event: DemoEvent, delayMs: number) => Promise<void>;
}
